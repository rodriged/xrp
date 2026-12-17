/* ══════════════════════════════════════════════════════
   Ideal Café — table reservations (off unless RESERVATIONS=on)
   ──────────────────────────────────────────────────────
   • Per-table booking: you list your tables and how many seats each has. A booking holds the
     smallest free table that fits the party for a set length of time, so a table can never be
     double-booked.
   • Guests book on the menu page (date, party size, a time that is free), get a code, and can look
     up, change or cancel with that code plus the last 4 digits of their phone.
   • Staff (kitchen screen, using the Live Sync staff key) see the day's bookings, add phone and
     walk-in bookings, move a booking to another table, mark it seated / done / no-show, and edit
     the tables and opening hours.
   • Optional deposit per guest, paid on Stripe Checkout. A guest who cancels in time (default 24
     hours before) is refunded automatically. A late cancel or no-show keeps the deposit; staff
     can still refund it by hand.
   • Optional text confirmation and reminder (needs Twilio, and the guest ticks the box).
   Data lives in data/reservations.json (set RESERVATIONS_DATA_FILE to move it).
   Times are in the café's time zone (RESERVATIONS_TZ).
   ══════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';     // no 0/O, 1/I/L
const ACTIVE = new Set(['booked', 'seated', 'pending']);
const STAFF_STATUSES = ['booked', 'seated', 'completed', 'no_show', 'cancelled'];

class ResError extends Error { constructor(status, code, message) { super(message || code); this.status = status; this.code = code; } }
const bad = (code, msg) => new ResError(400, code, msg);

/* ── time-zone helpers (no libraries) ─────────────── */
function zoneParts(ms, tz) {
  const p = {};
  new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(ms)).forEach(x => { if (x.type !== 'literal') p[x.type] = Number(x.value); });
  return p;
}
const zoneOffsetMs = (ms, tz) => { const p = zoneParts(ms, tz); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000; };
function localToMs(date, time, tz) {
  const [y, m, d] = date.split('-').map(Number), [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let ms = guess - zoneOffsetMs(guess, tz); const off2 = zoneOffsetMs(ms, tz);
  if (guess - off2 !== ms) ms = guess - off2;
  return ms;
}
const pad2 = n => String(n).padStart(2, '0');
const todayIn = tz => { const p = zoneParts(Date.now(), tz); return `${p.year}-${pad2(p.month)}-${pad2(p.day)}`; };
const validDate = s => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d = new Date(s + 'T12:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; };
const validTime = s => typeof s === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const weekday = date => new Date(date + 'T12:00:00Z').getUTCDay();
const addDays = (date, n) => new Date(new Date(date + 'T12:00:00Z').getTime() + n * 86400000).toISOString().slice(0, 10);
const minutesOf = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
const hhmm = mins => `${pad2(Math.floor(mins / 60))}:${pad2(mins % 60)}`;

/* ── input cleaning ───────────────────────────────── */
const cleanText = (v, max, label, required) => {
  const t = typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '';
  if (required && !t) throw bad('name_required', `${label} is required.`);
  if (t.length > max) throw bad('too_long', `${label} is too long.`);
  if (/[<>]/.test(t)) throw bad('bad_text', `${label} cannot contain < or >.`);
  return t;
};
const phoneOf = v => { const d = String(v == null ? '' : v).replace(/\D/g, ''); const n = d.length === 11 && d[0] === '1' ? d.slice(1) : d; return /^\d{10}$/.test(n) ? n : ''; };
const intIn = (v, min, max, code) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw bad(code, 'That number is not allowed.'); return n; };

function parseHoursEnv(s) {                                  // "11:00-21:00" for every day
  const m = /^(\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(String(s || '').trim());
  const h = m && validTime(m[1]) && validTime(m[2]) && minutesOf(m[1]) < minutesOf(m[2]) ? { open: m[1], close: m[2] } : { open: '11:00', close: '21:00' };
  return Array.from({ length: 7 }, () => ({ ...h }));
}
function parseTablesEnv(s) {                                 // "Table 1:2,Table 2:4"
  const out = [];
  String(s || '').split(',').map(x => x.trim()).filter(Boolean).forEach(e => {
    const i = e.lastIndexOf(':'), name = i > 0 ? e.slice(0, i).trim() : e, seats = i > 0 ? Number(e.slice(i + 1)) : 4;
    if (name && !/[<>]/.test(name) && Number.isInteger(seats) && seats >= 1 && seats <= 50) out.push({ id: out.length + 1, name: name.slice(0, 30), seats, active: true });
  });
  return out.length ? out : [1, 2, 3, 4, 5].map((n, i) => ({ id: n, name: `Table ${n}`, seats: i < 2 ? 2 : i < 4 ? 4 : 6, active: true }));
}

function mountReservations(app, o = {}) {
  const env = o.env || {};
  const PENDING_MIN = Number(env.RESERVATIONS_PENDING_MIN) > 0 ? Number(env.RESERVATIONS_PENDING_MIN) : 15;     // how long an unpaid deposit booking holds its table
  const enabled = !!o.enabled;
  if (!enabled) return { enabled: false };
  const tz = (() => { const z = env.RESERVATIONS_TZ || 'America/New_York'; try { zoneParts(Date.now(), z); return z; } catch (e) { console.error(`[Reservations] unknown time zone "${z}", using America/New_York`); return 'America/New_York'; } })();
  const file = o.file || path.join(__dirname, 'data', 'reservations.json');
  const num = (v, d, min, max) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : d; };
  const defaults = () => ({
    tables: parseTablesEnv(env.RESERVATIONS_TABLES), hours: parseHoursEnv(env.RESERVATIONS_HOURS), closedDates: [],
    durationMin: num(env.RESERVATIONS_DURATION_MIN, 90, 30, 300), slotMin: num(env.RESERVATIONS_SLOT_MIN, 30, 10, 120), lastSeatingMin: num(env.RESERVATIONS_LAST_SEATING_MIN, 60, 0, 240),
    leadMin: num(env.RESERVATIONS_LEAD_MIN, 60, 0, 1440), advanceDays: num(env.RESERVATIONS_ADVANCE_DAYS, 30, 1, 365), maxParty: num(env.RESERVATIONS_MAX_PARTY, 8, 1, 50),
    depositPerGuestCents: num(env.RESERVATIONS_DEPOSIT_PER_GUEST_CENTS, 0, 0, 100000), depositMinParty: num(env.RESERVATIONS_DEPOSIT_MIN_PARTY, 1, 1, 50),
    cancelCutoffHours: num(env.RESERVATIONS_CANCEL_CUTOFF_HOURS, 24, 0, 720), reminderHours: num(env.RESERVATIONS_REMINDER_HOURS, 3, 1, 48),
  });
  let db = { config: defaults(), bookings: [], nextId: 1, nextTableId: 100 };
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (j && j.config && Array.isArray(j.bookings)) db = { ...db, ...j, config: { ...defaults(), ...j.config } };
  } catch (e) { /* first run */ }
  const persist = () => {
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, file); }
    catch (e) { console.error('[Reservations] could not save:', e.message); }
  };
  const cfg = () => db.config;
  const stripe = o.stripe || null;
  const smsOn = !!(o.sendSms && /^(on|true|1|yes)$/i.test(env.RESERVATIONS_SMS || ''));
  const depositOn = () => !!(stripe && cfg().depositPerGuestCents > 0);
  const depositFor = party => depositOn() && party >= cfg().depositMinParty ? cfg().depositPerGuestCents * party : 0;

  /* ── availability ────────────────────────────── */
  const blocks = (b, now) => ACTIVE.has(b.status) && !(b.status === 'pending' && b.pendingUntil < now);
  function tableFree(tableId, startMs, endMs, excludeId, now) {
    return !db.bookings.some(b => b.id !== excludeId && b.tableId === tableId && blocks(b, now) && startMs < b.endMs && b.startMs < endMs);
  }
  function pickTable(party, startMs, endMs, excludeId, now) {
    const t = cfg().tables.filter(x => x.active && x.seats >= party).sort((a, b) => a.seats - b.seats || a.id - b.id);
    return t.find(x => tableFree(x.id, startMs, endMs, excludeId, now)) || null;
  }
  function hoursFor(date) { const c = cfg(); if (c.closedDates.includes(date)) return null; return c.hours[weekday(date)] || null; }
  function slotsFor(date, party, excludeId) {
    const c = cfg(), now = Date.now(), h = hoursFor(date);
    if (!h) return { closed: true, slots: [] };
    const slots = [], last = minutesOf(h.close) - c.lastSeatingMin;
    for (let m = minutesOf(h.open); m <= last; m += c.slotMin) {
      const time = hhmm(m), startMs = localToMs(date, time, tz), endMs = startMs + c.durationMin * 60000;
      const ok = startMs >= now + c.leadMin * 60000 && !!pickTable(party, startMs, endMs, excludeId, now);
      slots.push({ time, ok });
    }
    return { closed: false, slots };
  }
  function checkWhen(date, time, guest) {
    const c = cfg(), now = Date.now();
    if (!validDate(date) || !validTime(time)) throw bad('bad_when', 'Choose a date and time.');
    if (!guest) return;
    const today = todayIn(tz);
    if (date < today || date > addDays(today, c.advanceDays)) throw bad('out_of_range', `Bookings open up to ${c.advanceDays} days ahead.`);
    const h = hoursFor(date);
    if (!h) throw bad('closed', 'We are closed that day.');
    const m = minutesOf(time);
    if (m < minutesOf(h.open) || m > minutesOf(h.close) - c.lastSeatingMin || (m - minutesOf(h.open)) % c.slotMin !== 0) throw bad('bad_time', 'That time is not available.');
    if (localToMs(date, time, tz) < now + c.leadMin * 60000) throw bad('too_soon', 'Please book at least ' + (c.leadMin >= 60 ? Math.round(c.leadMin / 60) + ' hour(s)' : c.leadMin + ' minutes') + ' ahead, or call us.');
  }

  /* ── views ───────────────────────────────────── */
  const tableName = id => { const t = cfg().tables.find(x => x.id === id); return t ? t.name : ''; };
  const freeRefund = b => Date.now() <= b.startMs - cfg().cancelCutoffHours * 3600000;
  const guestView = b => ({
    code: b.code, name: b.name, party: b.party, date: b.date, time: b.time, status: b.status, notes: b.notes, lang: b.lang,
    deposit: b.deposit ? { cents: b.deposit.cents, status: b.deposit.status } : null, refundable: !!(b.deposit && b.deposit.status === 'paid' && freeRefund(b)),
    canChange: ['booked', 'pending'].includes(b.status) && b.startMs > Date.now(),
  });
  const staffView = b => ({ ...guestView(b), id: b.id, phone: b.phone, tableId: b.tableId, tableName: tableName(b.tableId), source: b.source, smsOptIn: b.smsOptIn, startMs: b.startMs, endMs: b.endMs, createdAt: b.createdAt, deposit: b.deposit ? { cents: b.deposit.cents, status: b.deposit.status } : null });

  /* ── texting ─────────────────────────────────── */
  const dayLabel = (b, lang) => new Date(b.startMs).toLocaleString(lang === 'es' ? 'es-US' : 'en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const venue = o.venueName || 'Ideal Café';
  const link = b => o.publicUrl ? ` ${o.publicUrl}${o.publicUrl.includes('?') ? '&' : '?'}res=${b.code}` : '';
  const SMS = {
    en: { booked: b => `${venue}: table for ${b.party} booked, ${dayLabel(b, 'en')}. Code ${b.code}.${link(b)}`, remind: b => `${venue}: reminder, table for ${b.party} today ${dayLabel(b, 'en')}. Code ${b.code}.${link(b)}`, cancel: b => `${venue}: your reservation ${b.code} is cancelled.` },
    es: { booked: b => `${venue}: mesa para ${b.party} reservada, ${dayLabel(b, 'es')}. Código ${b.code}.${link(b)}`, remind: b => `${venue}: recordatorio, mesa para ${b.party} hoy ${dayLabel(b, 'es')}. Código ${b.code}.${link(b)}`, cancel: b => `${venue}: tu reservación ${b.code} fue cancelada.` },
  };
  async function text(b, kind) {
    if (!smsOn || !b.smsOptIn || !b.phone) return;
    try { await o.sendSms('+1' + b.phone, (SMS[b.lang === 'es' ? 'es' : 'en'][kind])(b)); } catch (e) { console.error('[Reservations] text failed:', e.message); }
  }

  /* ── deposits ────────────────────────────────── */
  async function refund(b, why) {
    if (!b.deposit || b.deposit.status !== 'paid' || !stripe) return false;
    try { await stripe.refunds.create({ payment_intent: b.deposit.piId, metadata: { reservation: b.code, why: why || '' } }); b.deposit.status = 'refunded'; persist(); return true; }
    catch (e) { console.error('[Reservations] refund failed for', b.code, e.message); throw new ResError(502, 'refund_failed', 'The refund did not go through. Try again, or refund it in Stripe.'); }
  }
  async function settleDeposit(b) {            // ask Stripe whether the Checkout was paid; move the booking on if so
    if (!b.deposit || b.deposit.status !== 'pending' || !stripe) return b.deposit && b.deposit.status === 'paid';
    let s; try { s = await stripe.checkout.sessions.retrieve(b.deposit.sessionId); } catch (e) { return false; }
    if (s && s.payment_status === 'paid') {
      b.deposit.status = 'paid'; b.deposit.piId = typeof s.payment_intent === 'string' ? s.payment_intent : (s.payment_intent && s.payment_intent.id) || b.deposit.piId;
      if (b.status === 'pending') { b.status = 'booked'; delete b.pendingUntil; text(b, 'booked'); }
      else if (b.status === 'cancelled') { await refund(b, 'expired before payment arrived').catch(() => {}); }
      persist(); return true;
    }
    return false;
  }

  /* ── create / change / cancel ────────────────── */
  async function create(input, opts) {
    const c = cfg(), staff = !!(opts && opts.staff), now = Date.now();
    const name = cleanText(input.name, 60, 'Name', true);
    const phone = phoneOf(input.phone); if (!phone && !staff) throw bad('bad_phone', 'Enter a 10-digit phone number.'); if (!phone && input.phone) throw bad('bad_phone', 'Enter a 10-digit phone number.');
    const party = intIn(input.party, 1, staff ? 99 : c.maxParty, 'bad_party');
    const date = input.date, time = input.time; checkWhen(date, time, !staff);
    const notes = cleanText(input.notes, 200, 'Notes', false);
    const startMs = localToMs(date, time, tz), endMs = startMs + c.durationMin * 60000;
    let tableId = null;
    if (staff && input.tableId) {
      const t = c.tables.find(x => x.id === Number(input.tableId) && x.active); if (!t) throw bad('bad_table', 'Pick a table from the list.');
      if (!tableFree(t.id, startMs, endMs, 0, now) && !input.force) throw new ResError(409, 'table_taken', 'That table is already booked then.');
      tableId = t.id;
    } else {
      const t = pickTable(party, startMs, endMs, 0, now);
      if (!t && !(staff && input.force)) throw new ResError(409, 'no_table', 'No table is free then for that party size.');
      tableId = t ? t.id : null;
    }
    let code; do { code = Array.from(crypto.randomBytes(6), x => CODE_CHARS[x % CODE_CHARS.length]).join(''); } while (db.bookings.some(b => b.code === code));
    const dep = staff ? 0 : depositFor(party);
    const b = { id: db.nextId++, code, name, phone, party, date, time, startMs, endMs, tableId, notes, status: dep ? 'pending' : 'booked', source: staff ? 'staff' : 'guest',
      smsOptIn: !!input.smsOptIn && !!phone, lang: input.lang === 'es' ? 'es' : 'en', createdAt: now, deposit: null };
    let checkoutUrl = null;
    if (dep) {
      b.pendingUntil = now + PENDING_MIN * 60000;
      const base = o.publicUrl || (typeof input.returnUrl === 'string' && /^https?:\/\/[^\s]+$/.test(input.returnUrl) ? input.returnUrl : '');
      if (!base) throw new ResError(500, 'no_return_url', 'Deposits need PUBLIC_MENU_URL set on the server.');
      const sep = base.includes('?') ? '&' : '?';
      try {
        const s = await stripe.checkout.sessions.create({ mode: 'payment', client_reference_id: code,
          line_items: [{ quantity: 1, price_data: { currency: 'usd', unit_amount: dep, product_data: { name: `${venue} reservation deposit (${party} guest${party === 1 ? '' : 's'})` } } }],
          payment_intent_data: { metadata: { reservation: code } }, metadata: { reservation: code },
          success_url: `${base}${sep}res=${code}&paid=1`, cancel_url: `${base}${sep}res=${code}&paid=0`, expires_at: Math.floor(now / 1000) + 31 * 60 });
        b.deposit = { cents: dep, status: 'pending', sessionId: s.id }; checkoutUrl = s.url;
      } catch (e) { console.error('[Reservations] could not start deposit checkout:', e.message); throw new ResError(502, 'deposit_failed', 'Could not start the deposit payment. Please try again.'); }
    }
    db.bookings.push(b); persist();
    if (!dep) text(b, 'booked');
    return { booking: b, checkoutUrl };
  }

  const find = (code, phone4) => {
    const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), p = String(phone4 || '').replace(/\D/g, '');
    const b = db.bookings.find(x => x.code === c);
    if (!b || p.length !== 4 || !b.phone || b.phone.slice(-4) !== p) throw new ResError(404, 'not_found', 'We could not find that reservation. Check the code and the last 4 digits of the phone.');
    return b;
  };
  async function cancel(b, byStaff, keepDeposit) {
    if (!['booked', 'pending', 'seated'].includes(b.status)) throw new ResError(409, 'not_active', 'That reservation is not active.');
    if (b.status === 'seated' && !byStaff) throw new ResError(409, 'not_active', 'That reservation is not active.');
    const wasPaid = !!(b.deposit && b.deposit.status === 'paid');
    b.status = 'cancelled'; delete b.pendingUntil; persist();
    let refunded = false, forfeited = false;
    if (wasPaid) {
      if (!keepDeposit && (byStaff || freeRefund(b))) refunded = await refund(b, byStaff ? 'cancelled by staff' : 'cancelled in time');
      else forfeited = true;
    } else if (b.deposit && b.deposit.status === 'pending') b.deposit.status = 'void';
    text(b, 'cancel'); persist();
    return { refunded, forfeited };
  }
  function change(b, input) {
    if (!['booked', 'pending'].includes(b.status) || b.startMs <= Date.now()) throw new ResError(409, 'not_active', 'That reservation cannot be changed.');
    const c = cfg(), party = input.party === undefined ? b.party : intIn(input.party, 1, c.maxParty, 'bad_party');
    const date = input.date || b.date, time = input.time || b.time; checkWhen(date, time, true);
    if (party !== b.party && b.deposit && ['paid', 'pending'].includes(b.deposit.status)) throw new ResError(409, 'deposit_party', 'This booking has a deposit, so the party size cannot change. Cancel and book again.');
    const startMs = localToMs(date, time, tz), endMs = startMs + c.durationMin * 60000, t = pickTable(party, startMs, endMs, b.id, Date.now());
    if (!t) throw new ResError(409, 'no_table', 'No table is free then for that party size.');
    Object.assign(b, { party, date, time, startMs, endMs, tableId: t.id }); delete b.remindedAt; persist();
    return b;
  }

  /* ── background: expire unpaid, send reminders ── */
  async function sweep() {
    const now = Date.now();
    for (const b of db.bookings.filter(x => x.status === 'pending' && x.pendingUntil < now)) {
      if (await settleDeposit(b)) continue;
      b.status = 'cancelled'; if (b.deposit) b.deposit.status = 'void'; delete b.pendingUntil; persist();
    }
    if (smsOn) for (const b of db.bookings) {
      if (b.status === 'booked' && b.smsOptIn && !b.remindedAt && b.startMs > now && b.startMs - now <= cfg().reminderHours * 3600000) { b.remindedAt = now; persist(); await text(b, 'remind'); }
    }
    const cut = now - 400 * 86400000; const before = db.bookings.length;     // forget very old finished bookings
    db.bookings = db.bookings.filter(b => b.endMs > cut || ACTIVE.has(b.status));
    if (db.bookings.length !== before) persist();
  }
  setInterval(() => { sweep().catch(e => console.error('[Reservations] sweep failed:', e.message)); }, Number(env.RESERVATIONS_SWEEP_MS) > 0 ? Number(env.RESERVATIONS_SWEEP_MS) : 60000).unref();

  /* ── routes ──────────────────────────────────── */
  const hits = new Map();
  const limited = (req, res) => {
    const t = Date.now(), r = hits.get(req.ip) || { start: t, n: 0 };
    if (t - r.start > 60000) { r.start = t; r.n = 0; }
    r.n++; hits.set(req.ip, r);
    if (r.n > (Number(env.RESERVATIONS_RATE_PER_MIN) || 30)) { res.status(429).json({ error: 'Too many tries. Please wait a minute.', code: 'rate' }); return true; }
    return false;
  };
  setInterval(() => { const c = Date.now() - 120000; hits.forEach((r, ip) => { if (r.start < c) hits.delete(ip); }); }, 60000).unref();
  const reply = fn => async (req, res) => {
    try { await fn(req, res); }
    catch (e) { if (e instanceof ResError) return res.status(e.status).json({ error: e.message, code: e.code }); console.error('[Reservations]', e); res.status(500).json({ error: 'Something went wrong.', code: 'server_error' }); }
  };
  const pub = fn => reply((req, res) => { if (limited(req, res)) return; return fn(req, res); });
  const staffOnly = fn => reply((req, res) => {
    if (!o.isStaff || !o.isStaff(req.get('x-sync-key') || '')) throw new ResError(401, 'staff_only', 'Staff key required.');
    return fn(req, res);
  });

  app.get('/reservations/config', pub((req, res) => {
    const c = cfg();
    res.json({ enabled: true, tz, maxParty: c.maxParty, advanceDays: c.advanceDays, durationMin: c.durationMin, slotMin: c.slotMin, leadMin: c.leadMin, cancelCutoffHours: c.cancelCutoffHours,
      sms: smsOn, deposit: depositOn() ? { perGuestCents: c.depositPerGuestCents, minParty: c.depositMinParty } : null, today: todayIn(tz),
      hours: c.hours.map((h, d) => (h ? { day: d, open: h.open, close: h.close } : { day: d, closed: true })), closedDates: c.closedDates.filter(d => d >= todayIn(tz)) });
  }));
  app.get('/reservations/slots', pub((req, res) => {
    const date = req.query.date, party = intIn(req.query.party, 1, cfg().maxParty, 'bad_party');
    if (!validDate(date)) throw bad('bad_when', 'Choose a date.');
    const today = todayIn(tz); if (date < today || date > addDays(today, cfg().advanceDays)) return res.json({ closed: false, outOfRange: true, slots: [] });
    const own = req.query.code ? db.bookings.find(b => b.code === String(req.query.code).toUpperCase()) : null;   // when changing a booking, its own slot counts as free
    res.json(slotsFor(date, party, own ? own.id : 0));
  }));
  app.post('/reservations', pub(async (req, res) => {
    const r = await create(req.body || {}, { staff: false });
    res.status(201).json({ booking: guestView(r.booking), checkoutUrl: r.checkoutUrl });
  }));
  app.post('/reservations/lookup', pub(async (req, res) => { const b = find(req.body && req.body.code, req.body && req.body.phone4); await settleDeposit(b); res.json({ booking: guestView(b) }); }));
  app.post('/reservations/confirm-payment', pub(async (req, res) => { const b = find(req.body && req.body.code, req.body && req.body.phone4); const paid = await settleDeposit(b); res.json({ paid, booking: guestView(b) }); }));
  app.post('/reservations/cancel', pub(async (req, res) => { const b = find(req.body && req.body.code, req.body && req.body.phone4); const r = await cancel(b, false, false); res.json({ ...r, booking: guestView(b) }); }));
  app.post('/reservations/change', pub(async (req, res) => { const b = find(req.body && req.body.code, req.body && req.body.phone4); change(b, req.body || {}); res.json({ booking: guestView(b) }); }));

  const freeNow = () => {
    const c = cfg(), now = Date.now();
    return c.tables.filter(t => t.active && tableFree(t.id, now, now + 60000, 0, now)).map(t => {
      const next = db.bookings.filter(b => b.tableId === t.id && blocks(b, now) && b.startMs > now).sort((a, b) => a.startMs - b.startMs)[0];
      return { id: t.id, name: t.name, seats: t.seats, freeForMin: next ? Math.max(0, Math.floor((next.startMs - now) / 60000)) : null };
    }).sort((a, b) => a.seats - b.seats);
  };
  app.get('/reservations/staff/list', staffOnly((req, res) => {
    const date = validDate(req.query.date) ? req.query.date : todayIn(tz);
    const list = db.bookings.filter(b => b.date === date).sort((a, b) => a.startMs - b.startMs).map(staffView);
    res.json({ date, today: todayIn(tz), bookings: list, tables: cfg().tables, config: cfg(), freeNow: freeNow(), sms: smsOn, depositEnabled: depositOn() });
  }));
  app.post('/reservations/staff/book', staffOnly(async (req, res) => { const r = await create(req.body || {}, { staff: true }); res.status(201).json({ booking: staffView(r.booking) }); }));
  app.patch('/reservations/staff/:id', staffOnly(async (req, res) => {
    const b = db.bookings.find(x => x.id === Number(req.params.id)); if (!b) throw new ResError(404, 'not_found', 'Reservation not found.');
    const body = req.body || {}, c = cfg(), now = Date.now(); let refunded = false;
    if (body.status !== undefined) {
      if (!STAFF_STATUSES.includes(body.status)) throw bad('bad_status', 'Unknown status.');
      if (body.status === 'cancelled') { const r = await cancel(b, true, !!body.keepDeposit); refunded = r.refunded; }
      else {
        if (b.status === 'cancelled' && body.status === 'booked' && b.tableId && !tableFree(b.tableId, b.startMs, b.endMs, b.id, now)) throw new ResError(409, 'table_taken', 'That table has been given to someone else.');
        b.status = body.status; delete b.pendingUntil;
        if (body.status === 'seated') b.seatedAt = now;
        if (body.status === 'booked' && b.deposit && b.deposit.status === 'pending') b.deposit.status = 'void';
      }
    }
    const when = body.date !== undefined || body.time !== undefined || body.party !== undefined || body.tableId !== undefined;
    if (when) {
      const date = body.date || b.date, time = body.time || b.time, party = body.party === undefined ? b.party : intIn(body.party, 1, 99, 'bad_party'); checkWhen(date, time, false);
      const startMs = localToMs(date, time, tz), endMs = startMs + c.durationMin * 60000;
      let tableId = b.tableId;
      if (body.tableId !== undefined) { if (body.tableId === null) tableId = null; else { const t = c.tables.find(x => x.id === Number(body.tableId) && x.active); if (!t) throw bad('bad_table', 'Pick a table from the list.'); tableId = t.id; } }
      else if (date !== b.date || time !== b.time || party !== b.party) { const t = (b.tableId && c.tables.find(x => x.id === b.tableId && x.active && x.seats >= party && tableFree(x.id, startMs, endMs, b.id, now))) || pickTable(party, startMs, endMs, b.id, now); tableId = t ? t.id : null; if (!t && !body.force) throw new ResError(409, 'no_table', 'No table is free then for that party size.'); }
      if (tableId && !tableFree(tableId, startMs, endMs, b.id, now) && !body.force) throw new ResError(409, 'table_taken', 'That table is already booked then.');
      Object.assign(b, { date, time, party, startMs, endMs, tableId });
    }
    if (body.notes !== undefined) b.notes = cleanText(body.notes, 200, 'Notes', false);
    if (body.name !== undefined) b.name = cleanText(body.name, 60, 'Name', true);
    persist(); res.json({ booking: staffView(b), refunded });
  }));
  app.post('/reservations/staff/:id/refund', staffOnly(async (req, res) => {
    const b = db.bookings.find(x => x.id === Number(req.params.id)); if (!b) throw new ResError(404, 'not_found', 'Reservation not found.');
    if (!b.deposit || b.deposit.status !== 'paid') throw new ResError(409, 'no_deposit', 'There is no paid deposit to refund.');
    await refund(b, 'refunded by staff'); res.json({ booking: staffView(b) });
  }));
  app.put('/reservations/staff/config', staffOnly((req, res) => {
    const b = req.body || {}, cur = cfg(), next = { ...cur };
    ['durationMin:30:300', 'slotMin:10:120', 'lastSeatingMin:0:240', 'leadMin:0:1440', 'advanceDays:1:365', 'maxParty:1:50', 'depositPerGuestCents:0:100000', 'depositMinParty:1:50', 'cancelCutoffHours:0:720', 'reminderHours:1:48'].forEach(spec => {
      const [k, mn, mx] = spec.split(':'); if (b[k] !== undefined) next[k] = intIn(b[k], Number(mn), Number(mx), 'bad_' + k);
    });
    if (b.hours !== undefined) {
      if (!Array.isArray(b.hours) || b.hours.length !== 7) throw bad('bad_hours', 'Give opening hours for all 7 days.');
      next.hours = b.hours.map(h => { if (!h || h.closed) return null; if (!validTime(h.open) || !validTime(h.close) || minutesOf(h.open) >= minutesOf(h.close)) throw bad('bad_hours', 'Opening time must be before closing time (same day).'); return { open: h.open, close: h.close }; });
    }
    if (b.closedDates !== undefined) { if (!Array.isArray(b.closedDates) || b.closedDates.length > 200 || !b.closedDates.every(validDate)) throw bad('bad_dates', 'Closed dates look like 2026-12-25.'); next.closedDates = [...new Set(b.closedDates)].sort(); }
    if (b.tables !== undefined) {
      if (!Array.isArray(b.tables) || b.tables.length > 60) throw bad('bad_tables', 'Up to 60 tables.');
      const names = new Set(), out = b.tables.map(t => {
        const name = cleanText(t && t.name, 30, 'Table name', true); if (names.has(name.toLowerCase())) throw bad('bad_tables', 'Table names must be different.'); names.add(name.toLowerCase());
        const known = t.id && cur.tables.find(x => x.id === Number(t.id));
        return { id: known ? known.id : db.nextTableId++, name, seats: intIn(t.seats, 1, 50, 'bad_tables'), active: t.active !== false };
      });
      const now = Date.now(), keep = new Set(out.filter(t => t.active).map(t => t.id));
      const stuck = db.bookings.filter(x => x.tableId && ACTIVE.has(x.status) && x.endMs > now && !keep.has(x.tableId));
      if (stuck.length) throw new ResError(409, 'table_in_use', `${stuck.length} upcoming booking(s) use a table you are removing or switching off. Move them first.`);
      next.tables = out;
    }
    db.config = next; persist(); res.json({ config: next });
  }));

  console.log(`Reservations ON (${cfg().tables.filter(t => t.active).length} tables, time zone ${tz}${depositOn() ? ', deposits on' : ''}${smsOn ? ', texts on' : ''})`);
  return { enabled: true, sweep, create, db: () => db, tz };
}

module.exports = { mountReservations, localToMs, zoneParts };
