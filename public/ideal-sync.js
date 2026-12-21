/* ══════════════════════════════════════════════════════
   Ideal Café — Live Sync client (opt-in, off by default)
   ──────────────────────────────────────────────────────
   Load this in <head> of kiosk.html and kitchen.html. With no sync
   configuration it does nothing at all, and both pages keep working
   from localStorage exactly as before.

   TURN IT ON (once per device — the setting is remembered):
     guest page : kiosk.html?sync=https://your-server&venue=ideal
     kitchen    : kitchen.html?sync=https://your-server&venue=ideal&key=STAFF_KEY
   Use  sync=same  when the pages are served by the same server.
   A guest page that was never connected uses the venue file's "api" address
   (kiosk.html marks its script tag data-guest-fallback for this).
   TURN IT OFF:  add ?sync=off to either page.

   How it works: the pages keep reading and writing localStorage. This
   script watches the shared keys, sends only the *changes* to the server
   (merged by order id, so simultaneous orders never overwrite each
   other), and writes other devices' changes back into localStorage.
   ══════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var thisScript = document.currentScript;

  var LISTS = ['soreal_kitchen_orders', 'soreal_service_calls', 'soreal_waitlist'];
  var MAPS = ['soreal_table_status'];
  var SCALARS = ['soreal_table_count', 'soreal_wait_time', 'soreal_stripe_enabled',
                 'soreal_sms_enabled', 'soreal_todays_specials'];
  var ALL = LISTS.concat(MAPS, SCALARS);
  var CFG_KEY = 'ideal_sync_config', SNAP_KEY = 'ideal_sync_snap';

  var proto = Storage.prototype;
  var rawGet = proto.getItem, rawSet = proto.setItem, rawRemove = proto.removeItem;
  var ls;
  try { ls = window.localStorage; rawGet.call(ls, 'x'); } catch (e) { return; }  // storage blocked: stay out of the way

  function J(v) { return JSON.stringify(v); }
  function read(key) {
    var raw = rawGet.call(ls, key);
    if (raw === null) return null;
    if (LISTS.indexOf(key) !== -1) { try { var a = JSON.parse(raw); return Array.isArray(a) ? a : []; } catch (e) { return []; } }
    if (MAPS.indexOf(key) !== -1) { try { var o = JSON.parse(raw); return (o && typeof o === 'object') ? o : {}; } catch (e) { return {}; } }
    return raw;
  }
  function write(key, value) {
    applying = true;
    try {
      if (value === null || value === undefined) rawRemove.call(ls, key);
      else rawSet.call(ls, key, typeof value === 'string' ? value : J(value));
    } finally { applying = false; }
  }
  var applying = false;

  /* ── configuration ─────────────────────────────── */
  var cfg = null;
  try {
    var params = new URLSearchParams(location.search);
    if (window.XRP_STAGE) {
      // Keep the staff credential on the kitchen screen only. Do not put it in a URL.
      var kitchen = location.pathname.endsWith('/kitchen.html');
      var staffKey = kitchen ? sessionStorage.getItem('ideal_stage_staff') : '';
      if (kitchen && (!staffKey || params.get('setup') === '1')) {
        staffKey = window.prompt('Staging kitchen staff key') || '';
        if (staffKey) sessionStorage.setItem('ideal_stage_staff',staffKey);
        else sessionStorage.removeItem('ideal_stage_staff');
      }
      cfg = {url:location.origin,venue:window.XRP_STAGE,key:staffKey || ''};
    } else {
      if (params.has('sync')) {
        var s = params.get('sync');
        if (s === 'off') { rawRemove.call(ls, CFG_KEY); rawRemove.call(ls, SNAP_KEY); }
        else {
          var url = (s === 'same' || s === '1' || s === '') ? location.origin : s.replace(/\/+$/, '');
          rawSet.call(ls, CFG_KEY, J({ url: url, venue: params.get('venue') || 'default', key: params.get('key') || '' }));
          rawRemove.call(ls, SNAP_KEY);
        }
        ['sync', 'venue', 'key'].forEach(function (p) { params.delete(p); });
        var q = params.toString();
        if (window.history && history.replaceState) history.replaceState(null, '', location.pathname + (q ? '?' + q : '') + location.hash);
      }
      var raw = rawGet.call(ls, CFG_KEY);
      if (raw) cfg = JSON.parse(raw);
    }
  } catch (e) { cfg = null; }

  if (window.XRP_STAGE && !cfg) cfg = {url:location.origin,venue:window.XRP_STAGE,key:""};
  // Guest pages (script tag marked data-guest-fallback) that were never connected use the
  // venue's own server address ("api" in the venue file), as a guest: no staff key, nothing saved.
  // So table QR codes and shared links work on any phone. Staff pages still need ?sync=…&key=….
  if ((!cfg || !cfg.url) && thisScript && thisScript.hasAttribute('data-guest-fallback')) {
    var vApi = window.VENUE && typeof window.VENUE.api === 'string' ? window.VENUE.api.replace(/\/+$/, '') : '';
    if (/^https?:\/\/[^\s]+$/.test(vApi)) cfg = { url: vApi, venue: window.VENUE_ID || 'default', key: '' };
  }
  if (!cfg || !cfg.url) { window.IdealSync = { enabled: false, status: function () { return 'off'; } }; return; }

  var base = cfg.url + '/sync/' + encodeURIComponent(cfg.venue);
  var staff = !!cfg.key;
  var headers = { 'Content-Type': 'application/json' };
  if (cfg.key) headers['x-sync-key'] = cfg.key;

  /* ── last-known server state, remembered across reloads ── */
  var snap = {};
  try { snap = JSON.parse(rawGet.call(ls, SNAP_KEY) || '{}') || {}; } catch (e) { snap = {}; }
  function saveSnap() { try { rawSet.call(ls, SNAP_KEY, J(snap)); } catch (e) {} }

  var status = 'connecting';
  function setStatus(s) {
    if (s === status) return;
    status = s; paintDot();
    window.dispatchEvent(new CustomEvent('idealsync:status', { detail: s }));
  }

  /* ── three-way merge of one server value into local state ──
     server value R, last-synced value S (snap), local value L.   */
  function mergeList(L, S, R) {
    var sMap = {}, lMap = {}, i;
    (S || []).forEach(function (it) { sMap[it.id] = it; });
    L.forEach(function (it) { lMap[it.id] = it; });
    var out = [], nextSnap = [], seen = {};
    R.forEach(function (r) {
      seen[r.id] = true;
      var l = lMap[r.id], s = sMap[r.id];
      if (!l) {
        if (s) { nextSnap.push(s); return; }               // we removed it locally; push that later
        out.push(r); nextSnap.push(r); return;             // new from the server
      }
      var merged = staff ? r : Object.assign({}, l, r);     // guests only get a redacted copy: layer it over what they hold
      if (!s || J(l) === J(s) || J(merged) === J(l)) { out.push(merged); nextSnap.push(merged); }
      else { out.push(l); nextSnap.push(s); }               // local edit not pushed yet: keep it
    });
    L.forEach(function (l) {
      if (seen[l.id]) return;
      if (sMap[l.id]) return;                               // server removed it: drop it here too
      out.push(l);                                          // created here, not pushed yet
    });
    return { local: out, snap: nextSnap };
  }

  function mergeMap(L, S, R) {
    var out = {}, nextSnap = {}, k;
    S = S || {};
    for (k in R) {
      if (k in L && k in S && L[k] !== S[k] && L[k] !== R[k]) { out[k] = L[k]; nextSnap[k] = S[k]; }
      else if (!(k in L) && k in S) { nextSnap[k] = S[k]; }
      else { out[k] = R[k]; nextSnap[k] = R[k]; }
    }
    for (k in L) { if (!(k in R) && !(k in S)) out[k] = L[k]; }
    return { local: out, snap: nextSnap };
  }

  /* Apply the server's value for one key. Returns true if localStorage changed. */
  function applyRemote(key, R) {
    var before = rawGet.call(ls, key), firstTime = !(key in snap);
    var L = read(key), res, isList = LISTS.indexOf(key) !== -1, isMap = MAPS.indexOf(key) !== -1;

    if (!staff) {
      // Guests never write staff-controlled data, so the server is always right for it.
      if (isList) {
        R = Array.isArray(R) ? R : [];
        res = firstTime ? { local: R, snap: R } : mergeList(L || [], snap[key], R);
      } else {
        res = { local: R, snap: R };
      }
    } else if (isList) {
      if (!Array.isArray(R)) return false;                  // server has nothing yet: this device's data gets pushed to seed it
      res = firstTime ? { local: R, snap: R } : mergeList(L || [], snap[key], R);
    } else if (isMap) {
      if (R === null || typeof R !== 'object') return false;
      res = firstTime ? { local: R, snap: R } : mergeMap(L || {}, snap[key], R);
    } else {                                                // scalar: last write wins, unless this device has an unpushed edit
      if (R === null && firstTime) { snap[key] = null; return false; }
      var dirty = !firstTime && J(L) !== J(snap[key]);
      res = (dirty && L !== R) ? { local: L, snap: snap[key] } : { local: R, snap: R };
    }
    snap[key] = res.snap;
    write(key, res.local);
    return rawGet.call(ls, key) !== before;
  }

  // A slow snapshot or POST response must not undo a newer live status.
  var orderRev = -1, orderKey = 'soreal_kitchen_orders';
  var tracking = !staff && !!window.XRP_GUEST_STORE && location.pathname === '/kiosk.html';
  function applyKeys(keys, rev) {
    var changed = [];
    Object.keys(keys).forEach(function (k) {
      if (tracking && k === orderKey && Number.isInteger(rev)) {
        if (rev < orderRev) return;
        orderRev = rev;
      }
      if (ALL.indexOf(k) !== -1 && applyRemote(k, keys[k])) changed.push(k);
    });
    saveSnap();
    if (changed.length) window.dispatchEvent(new CustomEvent('idealsync:update', { detail: { keys: changed } }));
  }

  /* ── turn local changes into ops and push them ── */
  function buildOp(key) {
    var L = read(key), S = snap[key];
    if (LISTS.indexOf(key) !== -1) {
      var sMap = {}, lIds = {}, up = [], rm = [];
      (S || []).forEach(function (it) { sMap[it.id] = it; });
      (L || []).forEach(function (it) { lIds[it.id] = true; if (!sMap[it.id] || J(sMap[it.id]) !== J(it)) up.push(it); });
      Object.keys(sMap).forEach(function (id) { if (!lIds[id]) rm.push(id); });
      if (!staff) rm = [];
      return (up.length || rm.length) ? { key: key, upsert: up, remove: rm } : null;
    }
    if (!staff) return null;
    if (MAPS.indexOf(key) !== -1) {
      var set = {}, remove = [], n = 0, k; S = S || {}; L = L || {};
      for (k in L) if (L[k] !== S[k]) { set[k] = L[k]; n++; }
      for (k in S) if (!(k in L)) { remove.push(k); n++; }
      return n ? { key: key, set: set, remove: remove } : null;
    }
    var cur = L === undefined ? null : L, prev = (key in snap) ? snap[key] : null;
    return cur !== prev ? { key: key, value: cur } : null;
  }

  var timers = {}, inflight = false, retry = null;
  function schedule(key) {
    clearTimeout(timers[key]);
    timers[key] = setTimeout(function () { delete timers[key]; push(); }, 120);
  }
  function push() {
    if (inflight) { clearTimeout(retry); retry = setTimeout(push, 300); return; }
    var ops = ALL.map(buildOp).filter(Boolean);
    if (!ops.length) return;
    inflight = true;
    fetch(base + '/ops', { method: 'POST', headers: headers, body: J({ ops: ops }) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (data) { setStatus('connected'); applyKeys(data.keys || {},data.rev); })
      .catch(function () { setStatus('offline'); clearTimeout(retry); retry = setTimeout(push, 5000); })
      .then(function () { inflight = false; });
  }

  // Watch the shared keys for writes made by the page itself.
  proto.setItem = function (k, v) {
    rawSet.call(this, k, v);
    if (this === ls && !applying && ALL.indexOf(k) !== -1) schedule(k);
  };
  proto.removeItem = function (k) {
    rawRemove.call(this, k);
    if (this === ls && !applying && ALL.indexOf(k) !== -1) schedule(k);
  };

  /* ── pulling from the server ───────────────────── */
  function pull() {
    return fetch(base + '/state', { headers: headers })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (state) {
        setStatus('connected');
        var data = state.data || {};
        ALL.forEach(function (k) { if (!(k in data)) data[k] = null; });
        applyKeys(data,state.rev);   // staff devices seed any key the server has never seen from their own data (via push below)
        push();
      })
      .catch(function () { setStatus('offline'); });
  }

  var es = null, poller = null;
  // Native EventSource cannot attach the staff credential as a header.
  // Use the server's single-line JSON event stream with a reconnecting fetch.
  async function staffStream() {
    var connection={readyState:0},reader;
    es=connection;
    try {
      var response=await fetch(base+'/events',{headers:{'x-sync-key':cfg.key,Accept:'text/event-stream'},
        cache:'no-store',redirect:'error'});
      if (!response.ok || !response.body) throw Error('Stream unavailable');
      reader=response.body.getReader();
      connection.readyState=1;
      setStatus('connected');
      pull();
      var decoder=new TextDecoder(),pending='';
      while (true) {
        var chunk=await reader.read();
        if (chunk.done) break;
        pending+=decoder.decode(chunk.value,{stream:true});
        var lines=pending.split('\n');
        pending=lines.pop();
        for (var line of lines) {
          if (!line.startsWith('data:')) continue;
          var msg=JSON.parse(line.slice(5));
          applyKeys(msg.keys || {},msg.rev);
        }
      }
    } catch (err) { /* fall back to polling while reconnecting */ }
    finally {
      if (reader) reader.cancel().catch(function(){});
      connection.readyState=2;
      setStatus('offline');
      setTimeout(staffStream,3000);
    }
  }
  function connect() {
    if (staff) {
      if (typeof TextDecoder !== 'undefined' && typeof ReadableStream !== 'undefined') staffStream();
      return;
    }
    if (typeof EventSource === 'undefined') return;
    try { es = new EventSource(base + '/events'); } catch (e) { return; }
    es.onopen = function () { setStatus('connected'); pull(); };
    es.onmessage = function (ev) { try { var msg=JSON.parse(ev.data); applyKeys(msg.keys || {}, msg.rev); } catch (e) {} };
    es.onerror = function () { setStatus('offline'); };
  }
  // An open EventSource can still be stalled or buffered. Check only the
  // active guest's tickets and never write or re-submit an order here.
  var checking=false;
  async function checkOrder() {
    if (!tracking || checking || document.hidden || navigator.onLine===false) return;
    var active, rows;
    try {
      active=JSON.parse(rawGet.call(ls,'soreal_active_order') || 'null');
      if (!active || !active.id) return;
      rows=read(orderKey) || [];
    } catch (err) { return; }
    var current=rows.find(function(row){return row.id===active.id;});
    if (current && ['done','cancelled'].includes(current.status)) return;
    var controller=new AbortController();
    var timer=setTimeout(function(){controller.abort();},5000);
    checking=true;
    try {
      var r=await fetch(base+'/state?orders=1&since='+orderRev,
        {cache:'no-store',signal:controller.signal});
      if (r.status===204 || !r.ok) return;
      var state=await r.json();
      var list=state.data && state.data[orderKey];
      if (Array.isArray(list) && list.some(function(o){return o.id===active.id;}))
        applyKeys({[orderKey]:list},state.rev);
    } catch (err) { /* A transient disconnect leaves the last confirmed view intact. */ }
    finally {clearTimeout(timer); checking=false;}
  }
  if (tracking) {
    setInterval(checkOrder,2000);
    document.addEventListener('visibilitychange',checkOrder);
    window.addEventListener('pageshow',checkOrder);
    window.addEventListener('focus',checkOrder);
    window.addEventListener('xrp:track',checkOrder);
  }
  // Safety net: if the live stream is down, poll.
  poller = setInterval(function () { if (!es || es.readyState !== 1) pull(); }, 10000);
  window.addEventListener('online', function () { pull(); });

  /* ── a small status dot, staff device only ─────── */
  var dot = null;
  function paintDot() {
    if (!staff) return;
    if (!dot && document.body) {
      dot = document.createElement('div');
      dot.style.cssText = 'position:fixed;left:10px;bottom:10px;width:10px;height:10px;border-radius:50%;z-index:99999;opacity:.85;pointer-events:none';
      document.body.appendChild(dot);
    }
    if (dot) {
      dot.style.background = status === 'connected' ? '#3CB371' : status === 'offline' ? '#E5484D' : '#F59E0B';
      dot.title = 'Live Sync: ' + status;
    }
  }
  document.addEventListener('DOMContentLoaded', paintDot);

  window.IdealSync = {
    enabled: true,
    role: staff ? 'staff' : 'guest',
    url: cfg.url,
    key: staff ? cfg.key : '',
    status: function () { return status; },
    syncNow: function () { return pull(); },
  };

  pull().then(connect);
})();
