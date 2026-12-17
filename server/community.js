/* ══════════════════════════════════════════════════════
   Guest home page extras: events, the news / offers sign-up list, and celebration requests
   ──────────────────────────────────────────────────────
   On unless COMMUNITY=off. Data lives in DATA_DIR/community.json (COMMUNITY_DATA_FILE to move it).
   • Events: staff add them on the kitchen screen (Guests panel); guests see upcoming ones on home.html.
   • Sign-ups: guests leave a name and email and/or phone (and optionally a birthday) and agree to hear about
     offers. Staff see the count and download a CSV on the kitchen screen. A second sign-up with the same
     email or phone updates the first one instead of adding a copy.
   • Celebration requests (birthday, anniversary…): guests send occasion, date, party size and contact; they
     appear on the kitchen screen for staff to follow up (new → contacted → confirmed / declined).
     COMMUNITY_NOTIFY_SMS=+15551234567 also texts that number for each new request (needs Twilio).
   Guest submissions are rate limited per address. Staff routes need the Live Sync staff key.
   ══════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');

class CErr extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = m => new CErr(400, m);
const MAX_EVENTS = 60, MAX_REQUESTS = 2000, MAX_SIGNUPS = 20000;
const OCCASIONS = ['birthday', 'anniversary', 'graduation', 'shower', 'corporate', 'other'];
const REQ_STATUS = ['new', 'contacted', 'confirmed', 'declined'];

function todayIn(tz) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch (e) { return new Date().toISOString().slice(0, 10); }
}
const okDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const okTime = s => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
function text(v, label, max, required) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (required && !s) throw bad(label + ' is required.');
  if (s.length > max) throw bad(label + ' must be ' + max + ' characters or fewer.');
  if (/[<>]/.test(s)) throw bad(label + ' cannot contain < or >.');
  return s;
}
function image(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  const okRel = /^(?!.*\.\.)[A-Za-z0-9_\-./]+\.(png|jpe?g|webp|gif|avif)$/i.test(s) && !s.startsWith('//');
  if (s.length > 300 || (!okRel && !/^https:\/\/[^\s<>"']+$/i.test(s))) throw bad('Picture must be a file name like event.jpg or an https:// address.');
  return s;
}
const email = v => { const s = String(v == null ? '' : v).trim().toLowerCase(); if (!s) return ''; if (s.length > 120 || !/^[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}$/i.test(s)) throw bad('Please enter a valid email address.'); return s; };
const phone = v => { const d = String(v == null ? '' : v).replace(/[^\d+]/g, ''); if (!d) return ''; const n = d.replace(/\D/g, ''); if (n.length < 10 || n.length > 15) throw bad('Please enter a valid phone number.'); return n.length === 10 ? '+1' + n : '+' + n; };
const csvCell = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

function createCommunity(opts = {}) {
  const enabled = opts.enabled !== false;
  const tz = opts.tz || 'America/New_York';
  const file = opts.file || path.join(__dirname, 'data', 'community.json');
  let st = { nextId: 1, events: [], requests: [], signups: [] };
  if (enabled) {
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); st = { nextId: Number(j.nextId) || 1, events: j.events || [], requests: j.requests || [], signups: j.signups || [] }; }
    catch (e) { if (e.code !== 'ENOENT') console.error('[Community] could not read', file, '-', e.message, '(starting empty; the file was left untouched)'); }
  }
  function save() { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(st)); fs.renameSync(tmp, file); }   // written at once: a restart never loses a sign-up
  const nid = () => st.nextId++;

  function parseEvent(b, ex) {
    b = b || {}; const g = (k, d) => (b[k] !== undefined ? b[k] : d);
    const ti = g('title', ex && ex.title) || {}, tx = g('text', ex && ex.text) || {};
    const en = text(ti.en, 'Title (English)', 70, true), es = text(ti.es, 'Title (Spanish)', 70, false) || en;
    const ten = text(tx.en, 'Details (English)', 300, false), tes = text(tx.es, 'Details (Spanish)', 300, false) || ten;
    const date = String(g('date', ex ? ex.date : '') || '').trim(), time = String(g('time', ex ? ex.time : '') || '').trim(), endTime = String(g('endTime', ex ? ex.endTime : '') || '').trim();
    if (!okDate(date)) throw bad('Date must look like 2026-12-24.');
    if (time && !okTime(time)) throw bad('Start time must look like 18:30.');
    if (endTime && !okTime(endTime)) throw bad('End time must look like 21:00.');
    if (time && endTime && endTime <= time) throw bad('The end time is before the start time.');
    const a = g('active', ex ? ex.active : true);
    return { title: { en, es }, text: { en: ten, es: tes }, date, time, endTime, place: text(g('place', ex ? ex.place : ''), 'Place', 80, false), image: image(g('image', ex ? ex.image : '')), active: a !== false && a !== 'false' };
  }
  const pubEvent = e => ({ id: e.id, title: e.title, text: e.text, date: e.date, time: e.time, endTime: e.endTime, place: e.place, image: e.image });

  return {
    enabled,
    /* events */
    upcomingEvents() { const t = todayIn(tz); return st.events.filter(e => e.active && e.date >= t).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)).slice(0, 30).map(pubEvent); },
    allEvents() { return st.events.slice().sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)); },
    addEvent(b) { if (st.events.length >= MAX_EVENTS) throw bad('You can keep at most ' + MAX_EVENTS + ' events. Delete old ones first.'); const e = { id: nid(), ...parseEvent(b, null), createdAt: Date.now() }; st.events.push(e); save(); return e; },
    updateEvent(id, b) { const i = st.events.findIndex(e => e.id === id); if (i < 0) throw new CErr(404, 'Event not found.'); st.events[i] = { ...st.events[i], ...parseEvent(b, st.events[i]) }; save(); return st.events[i]; },
    removeEvent(id) { const i = st.events.findIndex(e => e.id === id); if (i < 0) throw new CErr(404, 'Event not found.'); st.events.splice(i, 1); save(); return id; },

    /* sign-ups */
    signup(b) {
      b = b || {};
      const name = text(b.name, 'Name', 60, true), em = email(b.email), ph = phone(b.phone);
      if (!em && !ph) throw bad('Please give an email address or a phone number.');
      if (b.offers !== true) throw bad('Please tick the box to agree to hear about offers.');
      let bd = String(b.birthday || '').trim();
      if (bd && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(bd)) throw bad('Birthday must be a month and day.');
      const lang = b.lang === 'es' ? 'es' : 'en';
      const ex = st.signups.find(s => (em && s.email === em) || (ph && s.phone === ph));
      if (ex) { Object.assign(ex, { name, email: em || ex.email, phone: ph || ex.phone, birthday: bd || ex.birthday, lang, updatedAt: Date.now() }); save(); return { updated: true }; }
      if (st.signups.length >= MAX_SIGNUPS) throw new CErr(507, 'The list is full.');
      st.signups.push({ id: nid(), name, email: em, phone: ph, birthday: bd, lang, offers: true, createdAt: Date.now(), consentAt: Date.now() });
      save(); return { updated: false };
    },
    signupSummary() { return { count: st.signups.length, recent: st.signups.slice(-50).reverse() }; },
    signupCsv() {
      const d = ms => new Date(ms).toISOString().slice(0, 10);
      const ph = p => /^\+1\d{10}$/.test(p || '') ? `(${p.slice(2, 5)}) ${p.slice(5, 8)}-${p.slice(8)}` : p;   // US numbers readable, without a leading + that spreadsheets mangle
      return ['Name,Email,Phone,Birthday (MM-DD),Language,Signed up,Agreed to offers']
        .concat(st.signups.map(s => [s.name, s.email, ph(s.phone), s.birthday, s.lang, d(s.createdAt), d(s.consentAt || s.createdAt)].map(csvCell).join(','))).join('\r\n') + '\r\n';
    },
    removeSignup(id) { const i = st.signups.findIndex(s => s.id === id); if (i < 0) throw new CErr(404, 'Sign-up not found.'); st.signups.splice(i, 1); save(); return id; },

    /* celebration requests */
    request(b) {
      b = b || {};
      const occasion = OCCASIONS.includes(b.occasion) ? b.occasion : 'other';
      const date = String(b.date || '').trim(), time = String(b.time || '').trim(), t = todayIn(tz);
      if (!okDate(date)) throw bad('Please choose a date.');
      if (date < t) throw bad('Please choose a date from today on.');
      if (Date.parse(date) - Date.parse(t) > 400 * 86400000) throw bad('Please choose a date within the next year.');
      if (time && !okTime(time)) throw bad('Please choose a time.');
      const guests = Number(b.guests);
      if (!Number.isInteger(guests) || guests < 1 || guests > 300) throw bad('Please enter the number of guests (1 to 300).');
      const name = text(b.name, 'Name', 60, true), ph = phone(b.phone), em = email(b.email);
      if (!ph && !em) throw bad('Please give a phone number or an email address so we can reach you.');
      const r = { id: nid(), occasion, date, time, guests, name, phone: ph, email: em, notes: text(b.notes, 'Notes', 500, false), lang: b.lang === 'es' ? 'es' : 'en', status: 'new', staffNote: '', createdAt: Date.now() };
      st.requests.push(r);
      if (st.requests.length > MAX_REQUESTS) {            // keep the newest; drop the oldest finished ones first
        const drop = st.requests.findIndex(x => x.status !== 'new'); st.requests.splice(drop >= 0 ? drop : 0, 1);
      }
      save(); return r;
    },
    requests() { return st.requests.slice(-300).reverse(); },
    updateRequest(id, b) {
      const r = st.requests.find(x => x.id === id); if (!r) throw new CErr(404, 'Request not found.');
      if (b && b.status !== undefined) { if (!REQ_STATUS.includes(b.status)) throw bad('Unknown status.'); r.status = b.status; }
      if (b && b.staffNote !== undefined) r.staffNote = text(b.staffNote, 'Staff note', 300, false);
      r.updatedAt = Date.now(); save(); return r;
    },
    removeRequest(id) { const i = st.requests.findIndex(x => x.id === id); if (i < 0) throw new CErr(404, 'Request not found.'); st.requests.splice(i, 1); save(); return id; },
    newRequests() { return st.requests.filter(r => r.status === 'new').length; },
  };
}

function mountCommunity(app, opts = {}) {
  const c = createCommunity(opts);
  const isStaff = opts.isStaff || (() => false);
  const off = (req, res, next) => c.enabled ? next() : res.status(404).json({ error: 'Not turned on (COMMUNITY=off).' });
  const needStaff = (req, res, next) => {
    if (!c.enabled) return res.status(404).json({ error: 'Not turned on (COMMUNITY=off).' });
    if (!isStaff(req.get('x-sync-key') || '')) return res.status(401).json({ error: 'Staff key required.' });
    next();
  };
  // Guests: a few submissions per address per hour.
  const hits = new Map();
  const limited = (req, res, max) => {
    const now = Date.now(), k = req.path + "|" + req.ip, r = hits.get(k) || { start: now, n: 0 };   // separate allowance per form
    if (now - r.start > 3600000) { r.start = now; r.n = 0; }
    r.n++; hits.set(k, r);
    if (r.n > max) { res.status(429).json({ error: 'Too many tries. Please try again later.' }); return true; }
    return false;
  };
  setInterval(() => { const cut = Date.now() - 3600000; hits.forEach((r, k) => { if (r.start < cut) hits.delete(k); }); }, 600000).unref();
  const reply = (res, fn, status) => { try { res.status(status || 200).json(fn()); } catch (e) { res.status(e.status || 500).json({ error: e.status ? e.message : 'Something went wrong.' }); } };
  const ids = v => Number(v);

  app.get('/community/events', off, (req, res) => res.json({ events: c.upcomingEvents() }));
  app.post('/community/signup', off, (req, res) => { if (limited(req, res, 10)) return; reply(res, () => ({ ok: true, ...c.signup(req.body) }), 201); });
  app.post('/community/celebrations', off, (req, res) => {
    if (limited(req, res, 6)) return;
    reply(res, () => {
      const r = c.request(req.body);
      if (typeof opts.onRequest === 'function') { try { opts.onRequest(r); } catch (e) { /* notifications never block the guest */ } }
      return { ok: true, id: r.id };
    }, 201);
  });

  app.get('/community/admin', needStaff, (req, res) => res.json({ events: c.allEvents(), requests: c.requests(), signups: c.signupSummary(), newRequests: c.newRequests() }));
  app.get('/community/new-count', needStaff, (req, res) => res.json({ newRequests: c.newRequests() }));
  app.post('/community/events', needStaff, (req, res) => reply(res, () => ({ event: c.addEvent(req.body), events: c.allEvents() }), 201));
  app.patch('/community/events/:id', needStaff, (req, res) => reply(res, () => ({ event: c.updateEvent(ids(req.params.id), req.body), events: c.allEvents() })));
  app.delete('/community/events/:id', needStaff, (req, res) => reply(res, () => ({ removed: c.removeEvent(ids(req.params.id)), events: c.allEvents() })));
  app.patch('/community/requests/:id', needStaff, (req, res) => reply(res, () => ({ request: c.updateRequest(ids(req.params.id), req.body), requests: c.requests(), newRequests: c.newRequests() })));
  app.delete('/community/requests/:id', needStaff, (req, res) => reply(res, () => ({ removed: c.removeRequest(ids(req.params.id)), requests: c.requests(), newRequests: c.newRequests() })));
  app.delete('/community/signups/:id', needStaff, (req, res) => reply(res, () => ({ removed: c.removeSignup(ids(req.params.id)), signups: c.signupSummary() })));
  app.get('/community/signups.csv', needStaff, (req, res) => {
    res.set('Content-Type', 'text/csv; charset=utf-8'); res.set('Content-Disposition', 'attachment; filename="signups.csv"'); res.set('Cache-Control', 'no-store');
    res.send('﻿' + c.signupCsv());
  });
  if (c.enabled) console.log('Guest home extras ON (events, sign-ups, celebration requests).');
  return c;
}

module.exports = { mountCommunity, createCommunity, OCCASIONS };
