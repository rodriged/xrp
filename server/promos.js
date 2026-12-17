/* ══════════════════════════════════════════════════════
   Ideal Café — promotions and advertising strip (off unless PROMOS=on)
   ──────────────────────────────────────────────────────
   • Staff (kitchen screen, using the Live Sync staff key) add short promotions: a title and a line of
     text in English and Spanish, an optional emoji badge and an optional picture, and an optional
     start and end date. They can reorder, hide, edit and delete them.
   • The guest page / kiosk shows the live ones as a strip along the bottom that scrolls when there are
     many. Dates are in the café's time zone (PROMOS_TZ, then REPORTS_TZ, then RESERVATIONS_TZ).
   • PROMOS_KIOSK_ONLY=on shows the strip only on the kiosk screen (?kiosk=1).
   Data lives in data/promos.json (set PROMOS_DATA_FILE to move it).
   ══════════════════════════════════════════════════════ */
const fs = require('fs');
const path = require('path');

const MAX_ITEMS = 30;
class PErr extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = m => new PErr(400, m);

function todayIn(tz) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()); }
  catch (e) { return new Date().toISOString().slice(0, 10); }
}
const okDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
const noTags = s => !/[<>]/.test(s);

function cleanText(v, label, max, required) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (required && !s) throw bad(label + ' is required.');
  if (s.length > max) throw bad(label + ' must be ' + max + ' characters or fewer.');
  if (!noTags(s)) throw bad(label + ' cannot contain < or >.');
  return s;
}
// A picture is either a file name / path on the same site (menu-photo.jpg, images/sale.png) or an https address.
function cleanImage(v) {
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  if (s.length > 300) throw bad('Picture address is too long.');
  const okRel = /^(?!.*\.\.)[A-Za-z0-9_\-./]+\.(png|jpe?g|webp|gif|svg|avif)$/i.test(s) && !s.startsWith('//');
  const okUrl = /^https:\/\/[^\s<>"']+$/i.test(s);
  if (!okRel && !okUrl) throw bad('Picture must be a file name like sale.jpg or an https:// address.');
  return s;
}
function cleanBadge(v) {
  const s = String(v == null ? '' : v).trim();
  if ([...s].length > 4) throw bad('Badge can be at most 4 characters (an emoji works well).');
  if (!noTags(s)) throw bad('Badge cannot contain < or >.');
  return s;
}

function createPromos(opts = {}) {
  const enabled = !!opts.enabled;
  const tz = opts.tz || 'America/New_York';
  const file = opts.file || path.join(__dirname, 'data', 'promos.json');
  let state = { nextId: 1, items: [] };
  if (enabled) {
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); if (j && Array.isArray(j.items)) state = { nextId: Number(j.nextId) || 1, items: j.items }; } catch (e) { /* first run */ }
  }
  function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(state)); fs.renameSync(tmp, file);
  }
  const statusOf = (it, today) => !it.active ? 'hidden' : (it.start && today < it.start) ? 'scheduled' : (it.end && today > it.end) ? 'ended' : 'live';
  const pub = it => ({ id: it.id, title: it.title, text: it.text, badge: it.badge, image: it.image });
  const full = (it, today) => ({ ...it, status: statusOf(it, today) });

  function parse(body, existing) {
    const b = body || {};
    const get = (k, d) => (b[k] !== undefined ? b[k] : d);
    const ti = get('title', existing && existing.title) || {}, tx = get('text', existing && existing.text) || {};
    const en = cleanText(ti.en, 'Title (English)', 60, true);
    const es = cleanText(ti.es, 'Title (Spanish)', 60, false) || en;
    const ten = cleanText(tx.en, 'Text (English)', 140, false);
    const tes = cleanText(tx.es, 'Text (Spanish)', 140, false) || ten;
    const start = String(get('start', existing ? existing.start : '') || '').trim(), end = String(get('end', existing ? existing.end : '') || '').trim();
    if (start && !okDate(start)) throw bad('Start date must look like 2026-12-01.');
    if (end && !okDate(end)) throw bad('End date must look like 2026-12-31.');
    if (start && end && end < start) throw bad('End date is before the start date.');
    return {
      title: { en, es }, text: { en: ten, es: tes }, badge: cleanBadge(get('badge', existing ? existing.badge : '')), image: cleanImage(get('image', existing ? existing.image : '')),
      start, end, active: get('active', existing ? existing.active : true) !== false && get('active', existing ? existing.active : true) !== 'false',
    };
  }
  return {
    enabled, kioskOnly: !!opts.kioskOnly,
    publicList() { const today = todayIn(tz); return state.items.filter(i => statusOf(i, today) === 'live').map(pub); },
    adminList() { const today = todayIn(tz); return state.items.map(i => full(i, today)); },
    add(body) {
      if (state.items.length >= MAX_ITEMS) throw bad('You can keep at most ' + MAX_ITEMS + ' promotions. Delete one first.');
      const it = { id: state.nextId++, ...parse(body, null) }; state.items.push(it); save(); return full(it, todayIn(tz));
    },
    update(id, body) {
      const i = state.items.findIndex(x => x.id === id); if (i < 0) throw new PErr(404, 'Promotion not found.');
      if (body && (body.move === 'up' || body.move === 'down')) {
        const j = body.move === 'up' ? i - 1 : i + 1, k = (j >= 0 && j < state.items.length) ? j : i;
        if (k !== i) { const t = state.items[i]; state.items[i] = state.items[k]; state.items[k] = t; save(); }
        return full(state.items[k], todayIn(tz));
      }
      const upd = { id, ...parse(body, state.items[i]) }; state.items[i] = upd; save(); return full(upd, todayIn(tz));
    },
    remove(id) {
      const i = state.items.findIndex(x => x.id === id); if (i < 0) throw new PErr(404, 'Promotion not found.');
      state.items.splice(i, 1); save(); return id;
    },
  };
}

function mountPromos(app, opts) {
  const p = createPromos(opts);
  const isStaff = opts.isStaff || (() => false);
  const needStaff = (req, res, next) => {
    if (!p.enabled) return res.status(404).json({ error: 'Promotions are not turned on.' });
    if (!isStaff(req.get('x-sync-key') || '')) return res.status(401).json({ error: 'Staff key required.' });
    next();
  };
  const reply = (res, fn, status) => { try { res.status(status || 200).json(fn()); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } };
  app.get('/promos', (req, res) => res.json(p.enabled ? { enabled: true, kioskOnly: p.kioskOnly, items: p.publicList() } : { enabled: false, items: [] }));
  app.get('/promos/all', needStaff, (req, res) => res.json({ enabled: true, kioskOnly: p.kioskOnly, items: p.adminList() }));
  app.post('/promos/items', needStaff, (req, res) => reply(res, () => ({ item: p.add(req.body), items: p.adminList() }), 201));
  app.patch('/promos/items/:id', needStaff, (req, res) => reply(res, () => ({ item: p.update(Number(req.params.id), req.body), items: p.adminList() })));
  app.delete('/promos/items/:id', needStaff, (req, res) => reply(res, () => ({ removed: p.remove(Number(req.params.id)), items: p.adminList() })));
  return p;
}
module.exports = { mountPromos, createPromos };
