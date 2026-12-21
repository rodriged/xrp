/* ══════════════════════════════════════════════════════
   Ideal Café — Live Sync
   ──────────────────────────────────────────────────────
   A small per-venue store that lets cafe-menu.html (guest phones)
   and kitchen.html (staff tablets) share state across devices,
   instead of through one browser's localStorage.

   Enabled only when SYNC_VENUES is set in .env, e.g.

       SYNC_VENUES=ideal:long-random-staff-key,other-cafe:another-key

   Each entry is  venueId:staffKey.  Staff (kitchen) send the key;
   guests send nothing and get restricted access:

     guests CAN   create orders, service calls and waitlist entries,
                  cancel their own waitlist entry, and read table
                  status, wait time, specials and payment toggles
     guests CANNOT read other guests' names/phones/notes (list items
                  are redacted to id + status + timestamps), change
                  anything staff-controlled, or delete anything

   Merge rules (so two phones ordering at once never overwrite
   each other):
     lists   (orders, service calls, waitlist) — merged by item id
     maps    (table status)                    — merged per field
     scalars (table count, wait time, toggles, specials) — last write wins
   ══════════════════════════════════════════════════════ */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const LIST_KEYS = {
  soreal_kitchen_orders: { prefix: 'ord_', guestStatus: 'placed' },
  soreal_service_calls:  { prefix: 'svc_', guestStatus: 'pending' },
  soreal_waitlist:       { prefix: 'wl_',  guestStatus: 'waiting' },
};
const MAP_KEYS = new Set(['soreal_table_status']);
const SCALAR_KEYS = new Set([
  'soreal_table_count', 'soreal_wait_time', 'soreal_stripe_enabled',
  'soreal_sms_enabled', 'soreal_todays_specials',
]);

// Fields a guest is allowed to see on list items that are not theirs.
const GUEST_VISIBLE = ['id', 'orderNum', 'status', 'placedAt', 'readyByEstimate',
  'items', 'createdAt', 'resolvedAt', 'joinedAt',
  'dlv', 'driver', 'outAt', 'deliveredAt'];      // delivery progress (driver = first name only)

const MAX_ITEM_BYTES = 16 * 1024;
const MAX_LIST_ITEMS = 1000;
const TERMINAL = new Set(['done', 'resolved', 'cancelled', 'seated']);

function parseVenues(spec) {
  const venues = {};
  (spec || '').split(',').map(s => s.trim()).filter(Boolean).forEach(entry => {
    const i = entry.indexOf(':');
    if (i < 1) return;
    const id = entry.slice(0, i).trim();
    const key = entry.slice(i + 1).trim();
    if (/^[a-z0-9_-]{1,40}$/i.test(id) && key.length >= 12) venues[id] = key;
  });
  return venues;
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a)), bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function pick(obj, fields) {
  const out = {};
  fields.forEach(f => { if (obj[f] !== undefined) out[f] = obj[f]; });
  return out;
}

function mountSync(app, options = {}) {
  const venues = parseVenues(options.venues);
  const dataFile = options.dataFile || path.join(__dirname, 'data', 'sync-store.json');
  const enabled = Object.keys(venues).length > 0;
  // Optional listener (used by inventory): called with (listKey, previousItem|null, newItem) whenever a list item is created or replaced.
  const notify = (key, prev, next) => { if (typeof options.onListItem === 'function') { try { options.onListItem(key, prev || null, next); } catch (e) { console.error('[Sync] listener failed:', e.message); } } };

  // store[venue] = { rev, data: { key: value } }
  let store = {}, loaded=false;
  try { store = JSON.parse(fs.readFileSync(dataFile, 'utf8')); loaded=true; } catch (err) {
    if (options.counterOnly && err.code!=='ENOENT') throw Error('Invalid staging sync file');
    store = {};
  }
  if (loaded && options.counterOnly) {
    const venue=Object.keys(venues)[0], state=store?.[venue];
    if (!state || Object.keys(store).length!==1 || !Number.isSafeInteger(state.rev) || state.rev<0 ||
        !state.data || typeof state.data!=='object' || Array.isArray(state.data))
      throw Error('Wrong venue or invalid staging sync store');
  }
  Object.keys(venues).forEach(v => {
    if (!store[v] || typeof store[v] !== 'object') store[v] = { rev: 0, data: {} };
  });

  let saveTimer=null, dirty=false, failed=false;
  function flush() {
    clearTimeout(saveTimer);
    saveTimer=null;
    if (!dirty) return;
    try {
      fs.mkdirSync(path.dirname(dataFile),{recursive:true});
      const tmp=dataFile+'.tmp';
      fs.writeFileSync(tmp,JSON.stringify(store),{mode:0o600,flush:true});
      fs.renameSync(tmp,dataFile);
      dirty=failed=false;
    } catch(err) { failed=true; throw err; }
  }
  function scheduleSave() {
    dirty=true;
    if (saveTimer) return;
    saveTimer=setTimeout(()=>{
      try { flush(); }
      catch {
        console.error('[Sync] store write failed');
        if (options.counterOnly) scheduleSave();
      }
    },failed ? 5000 : 400);
  }

  const owners = new WeakMap();
  const streams = {}; // venue -> Set of { res, staff }

  /* ── role + venue lookup ─────────────────────────── */
  function resolve(req, res) {
    if (!enabled) { res.status(503).json({ error: 'Sync is not configured on this server (set SYNC_VENUES in .env).' }); return null; }
    const venue = req.params.venue;
    if (!Object.prototype.hasOwnProperty.call(venues, venue)) { res.status(404).json({ error: 'Unknown venue' }); return null; }
    const supplied = req.get('x-sync-key') || req.query.key || '';
    const staff = supplied !== '' && safeEqual(supplied, venues[venue]);
    if (supplied !== '' && !staff) { res.status(401).json({ error: 'Invalid sync key' }); return null; }
    return { venue, staff, v: store[venue] };
  }

  /* ── what a given role is allowed to see ─────────── */
  function view(key, value, staff, guest) {
    if (guest) {
      if (key==='soreal_wait_time' || key==='soreal_todays_specials') return value;
      if (!Array.isArray(value) || !LIST_KEYS[key]) return null;
      if (key==='soreal_waitlist') {
        let waiting=0;
        return value.flatMap(row=>{
          if(row.status==='waiting') waiting++;
          return owners.get(row)===guest ? [{...pick(row,['id','status','joinedAt']),position:waiting}] : [];
        });
      }
      return value.filter(row=>owners.get(row)===guest).map(row=>pick(row,
        ['id','orderNum','status','placedAt','readyByEstimate','createdAt','resolvedAt','paid','refundState']));
    }
    if (staff || value === undefined || !LIST_KEYS[key] || !Array.isArray(value)) return value;
    return value.map(item => pick(item, GUEST_VISIBLE));
  }

  function snapshot(v, staff, guest) {
    const data = {};
    Object.keys(v.data).forEach(k => { data[k] = view(k, v.data[k], staff,guest); });
    return data;
  }

  function broadcast(venue, keys, rev) {
    (streams[venue] || new Set()).forEach(client => {
      const payload = {};
      keys.forEach(k => { payload[k] = view(k, store[venue].data[k], client.staff,client.guest); });
      client.res.write(`data: ${JSON.stringify({ rev, keys: payload })}\n\n`);
    });
  }

  /* ── apply one op, honoring the caller's role ────── */
  function validItem(item, prefix) {
    return item && typeof item === 'object' && !Array.isArray(item)
      && typeof item.id === 'string' && item.id.startsWith(prefix) && item.id.length <= 64
      && Buffer.byteLength(JSON.stringify(item)) <= MAX_ITEM_BYTES;
  }

  function applyOp(v, op, staff, internal=false,guest) {
    const key = op && op.key;
    if (typeof key !== 'string') return { error: 'missing key' };

    if (LIST_KEYS[key]) {
      const spec = LIST_KEYS[key];
      const list = Array.isArray(v.data[key]) ? v.data[key] : [];
      const byId = new Map(list.map(it => [it.id, it]));
      let changed = false;
      const upserts = Array.isArray(op.upsert) ? op.upsert : [];
      for (const item of upserts) {
        if (!validItem(item, spec.prefix)) continue;
        const existing = byId.get(item.id);
        if (guest && existing && owners.get(existing)!==guest) continue;
        if (!internal && key==='soreal_kitchen_orders' && existing?.payment==='pos') {
          item.payment='pos';
          item.paid=existing.paid===true;
        }
        // Device sync may update preparation status, never settle a counter ticket.
        if (!internal && key==='soreal_kitchen_orders' && (existing?.payment || item.payment)==='pay-at-counter') {
          item.payment='pay-at-counter';
          item.paid=existing?.paid===true;
          if (existing?.refundState) item.refundState=existing.refundState;
          else delete item.refundState;
          if (existing?.collected) item.collected=existing.collected;
          else delete item.collected;
        }
        if (staff) {
          if (existing && owners.has(existing)) owners.set(item,owners.get(existing));
          byId.set(item.id, item); changed = true; notify(key, existing, item);
        } else if (!existing) {
          if (byId.size >= MAX_LIST_ITEMS) continue;
          const made = { ...item, status: spec.guestStatus };
          if (guest) owners.set(made,guest);
          byId.set(item.id, made); changed = true; notify(key, null, made);   // guests can't create pre-advanced items
        } else if (key === 'soreal_waitlist' && item.status === 'cancelled' && existing.status === 'waiting') {
          const cancelled={...existing,status:'cancelled'};
          if (guest) owners.set(cancelled,guest);
          byId.set(item.id,cancelled); changed = true;    // a guest may leave the waitlist
        }
      }
      if (staff && Array.isArray(op.remove)) {
        op.remove.forEach(id => { if (byId.delete(id)) changed = true; });
      }
      if (!changed) return { changed: false };
      let next = [...byId.values()];
      if (next.length > MAX_LIST_ITEMS) {            // trim oldest finished items first
        const terminal = next.filter(it => TERMINAL.has(it.status));
        let excess = next.length - MAX_LIST_ITEMS;
        const drop = new Set(terminal.slice(0, excess).map(it => it.id));
        next = next.filter(it => !drop.has(it.id));
      }
      v.data[key] = next;
      return { changed: true };
    }

    if (!staff) return { error: 'staff only' };

    if (MAP_KEYS.has(key)) {
      const map = (v.data[key] && typeof v.data[key] === 'object') ? { ...v.data[key] } : {};
      let changed = false;
      if (op.set && typeof op.set === 'object') {
        Object.keys(op.set).slice(0, 500).forEach(f => {
          if (typeof op.set[f] === 'string' && op.set[f].length <= 40 && f.length <= 60) { map[f] = op.set[f]; changed = true; }
        });
      }
      if (Array.isArray(op.remove)) op.remove.forEach(f => { if (f in map) { delete map[f]; changed = true; } });
      if (changed) v.data[key] = map;
      return { changed };
    }

    if (SCALAR_KEYS.has(key)) {
      if (op.value === null) {
        if (key in v.data) { delete v.data[key]; return { changed: true }; }
        return { changed: false };
      }
      if (typeof op.value !== 'string' || op.value.length > 4000) return { error: 'bad value' };
      if (v.data[key] === op.value) return { changed: false };
      v.data[key] = op.value;
      return { changed: true };
    }
    return { error: 'unknown key' };
  }

  /* ── tiny per-IP rate limit for guests ───────────── */
  const hits = new Map();
  function guestRateOk(ip) {
    const now = Date.now();
    const rec = hits.get(ip) || { start: now, n: 0 };
    if (now - rec.start > 60000) { rec.start = now; rec.n = 0; }
    rec.n++; hits.set(ip, rec);
    return rec.n <= 60;
  }
  setInterval(() => { const cutoff = Date.now() - 120000; hits.forEach((r, ip) => { if (r.start < cutoff) hits.delete(ip); }); }, 60000).unref();

  /* ── routes ──────────────────────────────────────── */
  app.get('/sync/:venue/state', (req, res) => {
    const ctx = resolve(req, res); if (!ctx) return;
    if (req.guestSession && req.query.orders==='1') {
      res.set('Cache-Control','no-store');
      if (req.query.since===String(ctx.v.rev)) return res.status(204).end();
      const key='soreal_kitchen_orders';
      return res.json({rev:ctx.v.rev, data:{[key]:view(key,ctx.v.data[key],false,req.guestSession)||[]}});
    }
    res.json({ rev: ctx.v.rev, role: ctx.staff ? 'staff' : 'guest', data: snapshot(ctx.v, ctx.staff,req.guestSession) });
  });

  app.post('/sync/:venue/ops', (req, res) => {
    const ctx = resolve(req, res); if (!ctx) return;
    if (!ctx.staff && !guestRateOk(req.ip)) return res.status(429).json({ error: 'Too many requests' });
    const ops = Array.isArray(req.body && req.body.ops) ? req.body.ops.slice(0, 20) : [];
    if (req.guestSession && !require('./guest.cjs').validate(ops))
      return res.status(400).json({error:'Invalid preview order or service call'});
    if (options.counterOnly && !ctx.staff && ops.some(op =>
      op?.key === 'soreal_kitchen_orders' && Array.isArray(op.upsert) &&
      op.upsert.some(item => item?.payment !== 'pay-at-counter' || item.paid !== false)))
      return res.status(400).json({error:'Staging accepts unpaid counter orders only'});
    const touched = new Set(), rejected = [];
    ops.forEach(op => {
      const r = applyOp(ctx.v, op, ctx.staff,false,req.guestSession);
      if (r.error) rejected.push({ key: op && op.key, error: r.error });
      else if (r.changed) touched.add(op.key);
    });
    if (touched.size) {
      ctx.v.rev++;
      scheduleSave();
      broadcast(ctx.venue, [...touched], ctx.v.rev);
    }
    // Always send back the authoritative value of every key the caller touched, so a
    // rejected or partly-applied change is corrected on the client straight away.
    const keys = {};
    ops.forEach(op => { if (op && typeof op.key === 'string' && (LIST_KEYS[op.key] || MAP_KEYS.has(op.key) || SCALAR_KEYS.has(op.key))) {
      keys[op.key] = view(op.key, ctx.v.data[op.key], ctx.staff,req.guestSession) ?? null;
    } });
    res.json({ rev: ctx.v.rev, keys, rejected });
  });

  app.get('/sync/:venue/events', (req, res) => {
    const ctx = resolve(req, res); if (!ctx) return;
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write(`retry: 3000\n\n`);
    const client = { res, staff: ctx.staff, guest:req.guestSession };
    if (client.guest) {
      const expire=setTimeout(()=>res.end(),Math.max(1,client.guest.until-Date.now()));
      res.on('close',()=>clearTimeout(expire));
    }
    (streams[ctx.venue] = streams[ctx.venue] || new Set()).add(client);
    const beat = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => { clearInterval(beat); streams[ctx.venue].delete(client); });
  });

  /* Used by the POS to put kitchen tickets on the kitchen board. Acts as staff. */
  function upsert(venue, key, items) {
    if (!enabled || !Object.prototype.hasOwnProperty.call(venues, venue) || !LIST_KEYS[key]) return false;
    const v = store[venue];
    const r = applyOp(v, { key, upsert: items }, true, true);
    if (r.changed) { v.rev++; scheduleSave(); broadcast(venue, [key], v.rev); }
    return !!r.changed;
  }

  /** A copy of a list (used by the driver screen). */
  function list(venue, key) {
    if (!enabled || !Object.prototype.hasOwnProperty.call(venues, venue) || !LIST_KEYS[key]) return [];
    const l = store[venue].data[key];
    return Array.isArray(l) ? l.map(x => ({ ...x })) : [];
  }

  /* True if `key` is the staff key of `venue` (used to protect menu editing). */
  function isStaff(venue, key) {
    return enabled && Object.prototype.hasOwnProperty.call(venues, venue) && typeof key === 'string' && key !== '' && safeEqual(key, venues[venue]);
  }

  if (enabled) console.log(`Live Sync enabled for venue(s): ${Object.keys(venues).join(', ')}`);
  return { enabled, venues: Object.keys(venues), upsert, list, isStaff, flush, healthy:()=>!failed };
}

module.exports = { mountSync };
