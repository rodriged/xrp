/* ══════════════════════════════════════════════════════
   Ideal Café — gift card store
   ──────────────────────────────────────────────────────
   • Integer cents only. Codes are 16 random characters (about 80 bits),
     shown as XXXX-XXXX-XXXX-XXXX, from an alphabet without 0/O/1/I/L.
   • One JSON file (data/giftcards.json), rewritten atomically after every change.
     It is a single-process store: run ONE server process (pm2 fork mode, as in the README).
   • Every change is a ledger line on the card (issue, hold, redeem, release, refund, adjust, void),
     so a balance can always be explained.
   • Online checkout uses a HOLD: the money is taken off the card when the payment
     is started, committed when the payment succeeds, and given back by sweep()
     if the payment never completes.
   ══════════════════════════════════════════════════════ */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';   // 31 characters
const MAX_CARD_CENTS = 100000;                         // $1,000 per card or top-up
const HOLD_MS = 30 * 60 * 1000;

class GiftError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}

function normalizeCode(raw) {
  return String(raw == null ? '' : raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
}
function formatCode(norm) { return norm.match(/.{1,4}/g).join('-'); }

function createGiftCards(file, opts = {}) {
  const enabled = opts.enabled !== false;
  const minCents = opts.minCents || 500;
  const maxCents = Math.min(opts.maxCents || 50000, MAX_CARD_CENTS);
  const holdMs = opts.holdMs || HOLD_MS;
  let state = { cards: {}, holds: {}, purchases: {} };

  if (file) {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      state = { cards: j.cards || {}, holds: j.holds || {}, purchases: j.purchases || {} };
    } catch (e) {
      if (e.code !== 'ENOENT') console.error('Gift cards: could not read', file, '-', e.message, '(starting empty; the file was left untouched)');
    }
  }
  function save() {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state));
    fs.renameSync(tmp, file);
  }

  const now = () => Date.now();
  const ledger = (card, type, cents, ref, by) => {
    card.ledger.push({ ts: now(), type, cents, balance: card.balance, ref: ref || '', by: by || '' });
    if (card.ledger.length > 500) card.ledger.splice(1, card.ledger.length - 500);   // keep the issue line
  };

  function newCode() {
    for (let tries = 0; tries < 20; tries++) {
      let s = '';
      while (s.length < 16) {                       // rejection sampling: no modulo bias
        for (const b of crypto.randomBytes(32)) { if (b < 248 && s.length < 16) s += ALPHABET[b % 31]; }   // 248 = 31 * 8
      }
      if (!state.cards[s]) return s;
    }
    throw new GiftError(500, 'code_failed', 'Could not make a unique code.');
  }

  function cardOf(raw) {
    const c = state.cards[normalizeCode(raw)];
    if (!c) throw new GiftError(404, 'not_found', 'That gift card was not found. Check the code and try again.');
    if (c.status !== 'active') throw new GiftError(409, 'inactive', 'That gift card is no longer active.');
    return c;
  }

  const checkAmount = (cents, min, max) => {
    if (!Number.isInteger(cents) || cents < min || cents > max)
      throw new GiftError(400, 'bad_amount', `Amount must be between $${(min / 100).toFixed(2)} and $${(max / 100).toFixed(2)}.`);
    return cents;
  };

  const pub = c => ({ code: formatCode(c.code), last4: c.code.slice(-4), balanceCents: c.balance, status: c.status, source: c.source, createdAt: c.createdAt });

  const api = {
    enabled,
    minCents, maxCents, normalizeCode, formatCode,

    issue(cents, { source = 'counter', by = '', ref = '' } = {}) {
      checkAmount(cents, 100, MAX_CARD_CENTS);
      const code = newCode();
      const c = { code, balance: cents, initial: cents, status: 'active', source, createdAt: now(), ledger: [] };
      ledger(c, 'issue', cents, ref, by);
      state.cards[code] = c; save();
      return pub(c);
    },

    /** Balance lookup (what a guest or cashier sees). */
    balance(raw) { return pub(cardOf(raw)); },

    /** Admin view: includes inactive cards and the ledger. */
    detail(raw) {
      const c = state.cards[normalizeCode(raw)];
      if (!c) throw new GiftError(404, 'not_found', 'That gift card was not found.');
      return { ...pub(c), initialCents: c.initial, ledger: c.ledger.slice(-50) };
    },

    list(limit = 100) {
      return Object.values(state.cards).sort((a, b) => b.createdAt - a.createdAt).slice(0, limit)
        .map(c => ({ ...pub(c), last4: c.code.slice(-4), code: undefined, initialCents: c.initial }));
    },

    /** Cents taken off a card (ending last4) for an order since sinceMs, by its "order <num>" ledger ref.
        Used to check a ticket's "paid by gift card" amount before the POS counts it. */
    redeemedForOrder(orderNum, last4, sinceMs = 0) {
      const ref = 'order ' + String(orderNum || '').slice(0, 20), l4 = String(last4 || '');
      if (!orderNum || !/^[A-Z0-9]{4}$/i.test(l4)) return 0;
      let cents = 0;
      Object.values(state.cards).forEach(c => {
        if (!c.code.toUpperCase().endsWith(l4.toUpperCase())) return;
        c.ledger.forEach(e => { if (e.ts >= sinceMs && e.ref === ref) cents -= e.cents; });   // redeem lines are negative, refunds/credits positive
      });
      return Math.max(0, cents);
    },

    /** Take money off a card now (counter sale, or an order paid entirely by gift card). */
    redeem(raw, cents, { ref = '', by = '' } = {}) {
      const c = cardOf(raw);
      checkAmount(cents, 1, MAX_CARD_CENTS * 100);
      if (cents > c.balance) throw new GiftError(409, 'insufficient', `That gift card only has $${(c.balance / 100).toFixed(2)}.`);
      c.balance -= cents; ledger(c, 'redeem', -cents, ref, by); save();
      return pub(c);
    },

    /** Put money back on a card (refund of a gift-card payment, or a failed order). */
    credit(raw, cents, { ref = '', by = '', type = 'refund' } = {}) {
      const c = state.cards[normalizeCode(raw)];
      if (!c) throw new GiftError(404, 'not_found', 'That gift card was not found.');
      checkAmount(cents, 1, MAX_CARD_CENTS * 100);
      c.balance += cents; ledger(c, type, cents, ref, by); save();
      return pub(c);
    },

    adjust(raw, deltaCents, reason, by) {
      const c = state.cards[normalizeCode(raw)];
      if (!c) throw new GiftError(404, 'not_found', 'That gift card was not found.');
      if (!Number.isInteger(deltaCents) || deltaCents === 0 || Math.abs(deltaCents) > MAX_CARD_CENTS) throw new GiftError(400, 'bad_amount', 'Enter a whole-cent amount.');
      if (c.balance + deltaCents < 0) throw new GiftError(409, 'insufficient', 'That would take the balance below zero.');
      c.balance += deltaCents; ledger(c, 'adjust', deltaCents, String(reason || '').slice(0, 120), by); save();
      return pub(c);
    },

    setStatus(raw, status, by) {
      const c = state.cards[normalizeCode(raw)];
      if (!c) throw new GiftError(404, 'not_found', 'That gift card was not found.');
      if (!['active', 'void'].includes(status)) throw new GiftError(400, 'bad_status', 'Status must be active or void.');
      c.status = status; ledger(c, status === 'void' ? 'void' : 'reactivate', 0, '', by); save();
      return pub(c);
    },

    /* ── holds for online checkout ──────────────── */

    /** Reserve up to `wantCents` (never more than the balance). Returns the amount held. */
    hold(raw, wantCents, ref) {
      const c = cardOf(raw);
      if (!ref) throw new GiftError(500, 'ref_required', 'Hold needs a reference.');
      if (state.holds[ref]) return { cents: state.holds[ref].cents, balanceCents: c.balance };
      const cents = Math.min(c.balance, wantCents);
      if (cents <= 0) throw new GiftError(409, 'empty', 'That gift card has no balance left.');
      c.balance -= cents; ledger(c, 'hold', -cents, ref);
      state.holds[ref] = { card: c.code, cents, ts: now(), committed: false };
      save();
      return { cents, balanceCents: c.balance };
    },
    holdOf(ref) { return state.holds[ref] ? { ...state.holds[ref] } : null; },

    commit(ref) {
      const h = state.holds[ref];
      if (!h) return false;
      if (!h.committed) {
        h.committed = true; h.committedAt = now();
        const c = state.cards[h.card]; if (c) ledger(c, 'redeem', 0, ref);
        save();
      }
      return true;
    },
    release(ref) {
      const h = state.holds[ref];
      if (!h || h.committed) return false;
      const c = state.cards[h.card];
      if (c) { c.balance += h.cents; ledger(c, 'release', h.cents, ref); }
      delete state.holds[ref]; save();
      return true;
    },
    /** Re-take a hold that was already released (a late PayPal capture). Returns false if the card can't cover it. */
    retake(ref, raw, cents) {
      const c = state.cards[normalizeCode(raw)];
      if (!c || c.balance < cents) return false;
      c.balance -= cents; ledger(c, 'hold', -cents, ref);
      state.holds[ref] = { card: c.code, cents, ts: now(), committed: true, committedAt: now() };
      save(); return true;
    },

    /** Uncommitted holds older than the hold window. The caller decides each one's fate. */
    staleHolds() {
      const cut = now() - holdMs;
      return Object.entries(state.holds).filter(([, h]) => !h.committed && h.ts < cut).map(([ref, h]) => ({ ref, ...h }));
    },
    /** Committed holds are kept 90 days for lookups, then dropped. */
    prune() {
      const cut = now() - 90 * 86400000; let n = 0;
      for (const [ref, h] of Object.entries(state.holds)) if (h.committed && (h.committedAt || h.ts) < cut) { delete state.holds[ref]; n++; }
      if (n) save();
      return n;
    },

    /* ── online purchases (Stripe) ──────────────── */

    /** Called once a PaymentIntent has been verified as paid. Idempotent by PaymentIntent id. */
    issueForPurchase(piId, cents, meta = {}) {
      const have = state.purchases[piId];
      if (have) return { ...pub(state.cards[have.code]), already: true };
      const card = api.issue(cents, { source: 'online', ref: piId });
      state.purchases[piId] = { code: normalizeCode(card.code), ts: now(), cents, to: String(meta.to || '').slice(0, 60), from: String(meta.from || '').slice(0, 60) };
      save();
      return { ...card, already: false };
    },
    purchaseOf(piId) {
      const p = state.purchases[piId];
      return p ? { ...pub(state.cards[p.code]), already: true } : null;
    },
  };
  return api;
}

module.exports = { createGiftCards, GiftError, normalizeCode, formatCode, ALPHABET };
