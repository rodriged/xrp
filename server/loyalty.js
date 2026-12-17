/* ══════════════════════════════════════════════════════
   Ideal Café — loyalty program store
   ──────────────────────────────────────────────────────
   • A member is a phone number, a name and a 4-digit PIN chosen by the guest.
     Points can be EARNED by anyone who gives the phone number; they can only be
     SPENT or VIEWED online with the PIN (or by staff in the POS).
   • Points are whole numbers. Every change is a line in the member's history.
   • Online redemption uses a HOLD, like gift cards: points come off when the card
     payment starts, are kept when it succeeds, and are given back by the sweeper
     if the payment never completes.
   • One JSON file (data/loyalty.json), rewritten atomically. Run ONE server process.
   ══════════════════════════════════════════════════════ */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

class LoyaltyError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = 'loyalty_' + code; }   // prefixed so pages can tell it from a gift card error
}

/** US-style phone numbers: digits only, a leading 1 on 11 digits is dropped. Returns '' if it can't be a phone number. */
function normPhone(raw) {
  let d = String(raw == null ? '' : raw).replace(/\D/g, '');
  if (d.length === 11 && d[0] === '1') d = d.slice(1);
  return d.length === 10 ? d : '';
}

function createLoyalty(file, opts = {}) {
  const enabled = opts.enabled === true;
  const pointsPerDollar = Math.max(0, Number(opts.pointsPerDollar) || 1);
  const rewardPoints = Math.max(1, Math.floor(Number(opts.rewardPoints) || 100));
  const rewardCents = Math.max(1, Math.floor(Number(opts.rewardCents) || 500));
  const holdMs = opts.holdMs || 30 * 60 * 1000;
  const MAX_FAILS = 5, LOCK_MS = 10 * 60 * 1000;
  let state = { members: {}, holds: {}, earned: {} };

  if (file) {
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); state = { members: j.members || {}, holds: j.holds || {}, earned: j.earned || {} }; }
    catch (e) { if (e.code !== 'ENOENT') console.error('Loyalty: could not read', file, '-', e.message, '(starting empty; the file was left untouched)'); }
  }
  function save() {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  }
  const now = () => Date.now();
  const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString('hex');
  const log = (m, type, points, ref, by) => {
    m.ledger.push({ ts: now(), type, points, balance: m.points, ref: ref || '', by: by || '' });
    if (m.ledger.length > 300) m.ledger.splice(1, m.ledger.length - 300);
  };
  const pub = m => ({ phone: m.phone, last4: m.phone.slice(-4), name: m.name, points: m.points, lifetime: m.lifetime, rewardsAvailable: Math.floor(m.points / rewardPoints), createdAt: m.createdAt });

  function memberOf(phoneRaw) {
    const phone = normPhone(phoneRaw);
    if (!phone) throw new LoyaltyError(400, 'bad_phone', 'Enter a valid 10-digit phone number.');
    const m = state.members[phone];
    if (!m) throw new LoyaltyError(404, 'not_found', 'No rewards account for that phone number.');
    return m;
  }

  /** Points for an order: points-per-dollar on what the guest pays for the food (after discounts, before tax and tip). */
  const pointsFor = cents => (cents > 0 ? Math.floor(cents * pointsPerDollar / 100) : 0);
  /** How many rewards can be used on an order, and the discount they give. `remainingCents` = what is left to pay for food. */
  function rewardPlan(requested, pointsAvailable, capCents) {
    const cap = Math.max(0, capCents);
    const n = Math.max(0, Math.min(Math.floor(requested) || 0, Math.floor(pointsAvailable / rewardPoints), Math.ceil(cap / rewardCents)));
    return { rewards: n, cents: Math.min(n * rewardCents, cap), points: n * rewardPoints };
  }

  const api = {
    enabled, pointsPerDollar, rewardPoints, rewardCents, normPhone, pointsFor, rewardPlan, LoyaltyError,

    join(phoneRaw, name, pin) {
      const phone = normPhone(phoneRaw);
      if (!phone) throw new LoyaltyError(400, 'bad_phone', 'Enter a valid 10-digit phone number.');
      const nm = String(name || '').trim().slice(0, 40);
      if (!nm) throw new LoyaltyError(400, 'name_required', 'Enter your name.');
      if (/[<>]/.test(nm)) throw new LoyaltyError(400, 'bad_name', 'The name has characters we cannot accept.');
      if (!/^\d{4}$/.test(String(pin))) throw new LoyaltyError(400, 'bad_pin', 'The PIN must be 4 digits.');
      if (state.members[phone]) throw new LoyaltyError(409, 'exists', 'That phone number already has a rewards account.');
      const salt = crypto.randomBytes(16).toString('hex');
      const m = { phone, name: nm, salt, pinHash: hashPin(String(pin), salt), points: 0, lifetime: 0, createdAt: now(), fails: 0, lockUntil: 0, ledger: [] };
      log(m, 'join', 0);
      state.members[phone] = m; save();
      return pub(m);
    },

    /** Check the PIN (5 wrong tries lock the account for 10 minutes). Returns the member. */
    verify(phoneRaw, pin) {
      const m = memberOf(phoneRaw);
      if (m.lockUntil > now()) throw new LoyaltyError(429, 'locked', 'Too many wrong PINs. Try again in a few minutes.');
      const a = Buffer.from(hashPin(String(pin == null ? '' : pin), m.salt), 'hex'), b = Buffer.from(m.pinHash, 'hex');
      if (!(a.length === b.length && crypto.timingSafeEqual(a, b))) {
        m.fails = (m.fails || 0) + 1;
        if (m.fails >= MAX_FAILS) { m.fails = 0; m.lockUntil = now() + LOCK_MS; }
        save();
        throw new LoyaltyError(403, 'bad_pin', 'Wrong PIN.');
      }
      if (m.fails) { m.fails = 0; save(); }
      return pub(m);
    },

    /** Staff view (no PIN): used by the POS. */
    lookup(phoneRaw) { return pub(memberOf(phoneRaw)); },
    exists(phoneRaw) { const p = normPhone(phoneRaw); return !!(p && state.members[p]); },
    detail(phoneRaw) { const m = memberOf(phoneRaw); return { ...pub(m), ledger: m.ledger.slice(-30) }; },
    list(limit = 200) {
      return Object.values(state.members).sort((a, b) => b.createdAt - a.createdAt).slice(0, limit).map(pub);
    },
    resetPin(phoneRaw, pin) {
      const m = memberOf(phoneRaw);
      if (!/^\d{4}$/.test(String(pin))) throw new LoyaltyError(400, 'bad_pin', 'The PIN must be 4 digits.');
      m.salt = crypto.randomBytes(16).toString('hex'); m.pinHash = hashPin(String(pin), m.salt); m.fails = 0; m.lockUntil = 0; save();
    },

    /** Add points once per `ref` (a second call with the same ref does nothing). Returns the points added, or 0. */
    earn(phoneRaw, points, ref, by) {
      if (!Number.isInteger(points) || points <= 0) return 0;
      const phone = normPhone(phoneRaw), m = state.members[phone];
      if (!m) return 0;
      if (ref) {
        if (state.earned[ref]) return 0;
        state.earned[ref] = now();
        const keys = Object.keys(state.earned);
        if (keys.length > 20000) keys.sort((a, b) => state.earned[a] - state.earned[b]).slice(0, 5000).forEach(k => delete state.earned[k]);
      }
      m.points += points; m.lifetime += points; log(m, 'earn', points, ref, by); save();
      return points;
    },
    /** Take points off now (counter redemption). */
    spend(phoneRaw, points, ref, by) {
      const m = memberOf(phoneRaw);
      if (!Number.isInteger(points) || points <= 0) throw new LoyaltyError(400, 'bad_points', 'Invalid points.');
      if (points > m.points) throw new LoyaltyError(409, 'insufficient', 'Not enough points.');
      m.points -= points; log(m, 'redeem', -points, ref, by); save();
      return pub(m);
    },
    /** Give points back (a removed reward, or a refunded order's points taken back with a negative `points`). */
    credit(phoneRaw, points, ref, by, type = 'return') {
      const m = memberOf(phoneRaw);
      if (!Number.isInteger(points) || points === 0) return pub(m);
      const delta = points < 0 ? -Math.min(-points, m.points) : points;    // points taken back never go below zero
      m.points += delta; if (delta > 0 && type === 'return') { /* a returned reward is not new lifetime points */ }
      log(m, type, delta, ref, by); save();
      return pub(m);
    },
    adjust(phoneRaw, delta, reason, by) {
      const m = memberOf(phoneRaw);
      if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > 100000) throw new LoyaltyError(400, 'bad_points', 'Enter a whole number of points.');
      if (m.points + delta < 0) throw new LoyaltyError(409, 'insufficient', 'That would take the points below zero.');
      m.points += delta; log(m, 'adjust', delta, String(reason || '').slice(0, 120), by); save();
      return pub(m);
    },

    /* ── holds for online checkout ──────────────── */
    hold(phoneRaw, points, ref) {
      const m = memberOf(phoneRaw);
      if (state.holds[ref]) return state.holds[ref].points;
      if (!Number.isInteger(points) || points <= 0 || points > m.points) throw new LoyaltyError(409, 'insufficient', 'Not enough points.');
      m.points -= points; log(m, 'hold', -points, ref);
      state.holds[ref] = { phone: m.phone, points, ts: now(), committed: false }; save();
      return points;
    },
    holdOf(ref) { return state.holds[ref] ? { ...state.holds[ref] } : null; },
    commit(ref) {
      const h = state.holds[ref]; if (!h) return false;
      if (!h.committed) { h.committed = true; h.committedAt = now(); const m = state.members[h.phone]; if (m) log(m, 'redeem', 0, ref); save(); }
      return true;
    },
    release(ref) {
      const h = state.holds[ref]; if (!h || h.committed) return false;
      const m = state.members[h.phone]; if (m) { m.points += h.points; log(m, 'release', h.points, ref); }
      delete state.holds[ref]; save(); return true;
    },
    staleHolds() { const cut = now() - holdMs; return Object.entries(state.holds).filter(([, h]) => !h.committed && h.ts < cut).map(([ref, h]) => ({ ref, ...h })); },
    prune() {
      const cut = now() - 90 * 86400000; let n = 0;
      for (const [ref, h] of Object.entries(state.holds)) if (h.committed && (h.committedAt || h.ts) < cut) { delete state.holds[ref]; n++; }
      if (n) save(); return n;
    },
  };
  return api;
}

module.exports = { createLoyalty, LoyaltyError, normPhone };
