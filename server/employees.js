'use strict';
/**
 * Employee management for the Ideal POS (EMPLOYEES=on).
 * Profiles and permissions, time clock with breaks, timesheets and labor cost, weekly schedule,
 * and per-employee sales, tips, voids and refunds. Mounted by pos.js on the same router and database.
 */
const { zoneParts, localToMs } = require('./reservations');

const PERMS = ['discount', 'void', 'refund', 'closeZero', 'reports'];   // what a cashier can be allowed to do without a manager PIN
const MIN = 60000;

function setupEmployees({ db, router, wrap, needManager, str, bad, HttpError, audit, tz, cfg, tabTotals }) {
  const q = sql => db.prepare(sql);
  const TZ = (() => { try { zoneParts(Date.now(), tz); return tz; } catch (e) { return 'America/New_York'; } })();
  const C = { phoneClock: !!cfg.phoneClock, overtimeHours: cfg.overtimeHours, otMult: cfg.otMult, maxShiftHours: cfg.maxShiftHours };

  db.exec(`
    CREATE TABLE IF NOT EXISTS emp_profiles(
      user_id INTEGER PRIMARY KEY REFERENCES users(id), phone TEXT NOT NULL DEFAULT '', email TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
      hire_date TEXT NOT NULL DEFAULT '', pay_cents INTEGER NOT NULL DEFAULT 0, notes TEXT NOT NULL DEFAULT '', perms TEXT NOT NULL DEFAULT '[]');
    CREATE TABLE IF NOT EXISTS emp_time(
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), clock_in INTEGER NOT NULL, clock_out INTEGER,
      source TEXT NOT NULL DEFAULT 'pos', note TEXT NOT NULL DEFAULT '', break_adj_min INTEGER NOT NULL DEFAULT 0, edited_by INTEGER, edited_at INTEGER);
    CREATE TABLE IF NOT EXISTS emp_breaks(id INTEGER PRIMARY KEY, entry_id INTEGER NOT NULL REFERENCES emp_time(id), start_at INTEGER NOT NULL, end_at INTEGER);
    CREATE TABLE IF NOT EXISTS emp_shifts(
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), date TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '', notes TEXT NOT NULL DEFAULT '', published INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS idx_emp_time_user ON emp_time(user_id, clock_in);
    CREATE INDEX IF NOT EXISTS idx_emp_shift_date ON emp_shifts(date);
  `);

  /* ── small helpers ─────────────────────────────── */
  const p2 = n => String(n).padStart(2, '0');
  const ymdOf = ms => { const z = zoneParts(ms, TZ); return `${z.year}-${p2(z.month)}-${p2(z.day)}`; };
  const hmOf = ms => { const z = zoneParts(ms, TZ); return `${p2(z.hour)}:${p2(z.minute)}`; };
  const isYmd = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
  const isHm = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  const addDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const weekStart = ymd => { const dow = new Date(ymd + 'T12:00:00Z').getUTCDay(); return addDays(ymd, -((dow + 6) % 7)); };   // Monday
  const dayMs = ymd => localToMs(ymd, '00:00', TZ);
  const clean = (v, max) => str(v, max).replace(/[\u0000-\u001f]/g, ' ');
  const csvCell = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const sendCsv = (res, name, lines) => { res.set('Content-Type', 'text/csv; charset=utf-8'); res.set('Content-Disposition', `attachment; filename="${name}"`); res.send('﻿' + lines.join('\r\n') + '\r\n'); };
  const userRow = id => q('SELECT id,name,role,active FROM users WHERE id=?').get(id);
  const needUser = id => { const u = Number.isInteger(id) ? userRow(id) : null; if (!u) throw new HttpError(404, 'not_found', 'Staff member not found'); return u; };
  function range(req, maxDays) {
    const today = ymdOf(Date.now());
    const to = isYmd(req.query.to) ? req.query.to : today;
    const from = isYmd(req.query.from) ? req.query.from : addDays(to, -6);
    if (from > to) throw bad('bad_range', 'The start date must be before the end date.');
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > maxDays) throw bad('bad_range', `Choose a range of ${maxDays} days or less.`);
    return { from, to, fromMs: dayMs(from), toMs: dayMs(addDays(to, 1)) };
  }

  /* ── profiles and permissions ──────────────────── */
  const blank = id => ({ user_id: id, phone: '', email: '', title: '', hire_date: '', pay_cents: 0, notes: '', perms: '[]' });
  const profileOf = id => q('SELECT * FROM emp_profiles WHERE user_id=?').get(id) || blank(id);
  const permsOf = id => { try { return JSON.parse(profileOf(id).perms).filter(p => PERMS.includes(p)); } catch (e) { return []; } };
  const has = (id, perm) => typeof id === 'number' && permsOf(id).includes(perm);

  /* ── time clock ────────────────────────────────── */
  const openEntry = uid => q('SELECT * FROM emp_time WHERE user_id=? AND clock_out IS NULL ORDER BY id DESC LIMIT 1').get(uid);
  const openBreak = eid => q('SELECT * FROM emp_breaks WHERE entry_id=? AND end_at IS NULL ORDER BY id DESC LIMIT 1').get(eid);
  const staleAfter = () => C.maxShiftHours * 60 * MIN;
  function entryInfo(e, nowMs) {
    const stale = e.clock_out === null && nowMs - e.clock_in > staleAfter();
    const end = e.clock_out !== null ? e.clock_out : Math.min(nowMs, e.clock_in + staleAfter());   // an entry nobody closed stops counting after the maximum shift length
    const brk = q('SELECT start_at,end_at FROM emp_breaks WHERE entry_id=?').all(e.id).reduce((s, b) => s + Math.max(0, Math.min(b.end_at === null ? end : b.end_at, end) - Math.min(b.start_at, end)), 0);
    const breakMin = Math.round(brk / MIN) + e.break_adj_min;
    const minutes = Math.max(0, Math.round((end - e.clock_in) / MIN) - breakMin);
    return { id: e.id, userId: e.user_id, in: e.clock_in, out: e.clock_out, date: ymdOf(e.clock_in), inTime: hmOf(e.clock_in), outTime: e.clock_out === null ? '' : hmOf(e.clock_out), breakMin, minutes, source: e.source, note: e.note, stale, manual: !!e.edited_by };
  }
  function clock(uid, action, source) {
    const nowMs = Date.now(); const e = openEntry(uid);
    if (action === 'in') {
      if (e) throw new HttpError(409, 'already_clocked_in', 'You are already clocked in.');
      q('INSERT INTO emp_time(user_id,clock_in,source) VALUES(?,?,?)').run(uid, nowMs, source);
      audit(uid, 'clock_in', { source });
    } else {
      if (!e) throw new HttpError(409, 'not_clocked_in', 'You are not clocked in.');
      const b = openBreak(e.id);
      if (action === 'break_start') {
        if (b) throw new HttpError(409, 'already_on_break', 'You are already on a break.');
        q('INSERT INTO emp_breaks(entry_id,start_at) VALUES(?,?)').run(e.id, nowMs);
      } else if (action === 'break_end') {
        if (!b) throw new HttpError(409, 'not_on_break', 'You are not on a break.');
        q('UPDATE emp_breaks SET end_at=? WHERE id=?').run(nowMs, b.id);
      } else if (action === 'out') {
        if (b) q('UPDATE emp_breaks SET end_at=? WHERE id=?').run(nowMs, b.id);
        q('UPDATE emp_time SET clock_out=? WHERE id=?').run(nowMs, e.id);
        audit(uid, 'clock_out', { source });
      }
    }
  }
  function weekMinutes(uid, nowMs) {
    const ws = weekStart(ymdOf(nowMs)); const rows = q('SELECT * FROM emp_time WHERE user_id=? AND clock_in>=? AND clock_in<?').all(uid, dayMs(ws), dayMs(addDays(ws, 7)));
    const td = ymdOf(nowMs); let week = 0, today = 0;
    rows.forEach(r => { const i = entryInfo(r, nowMs); week += i.minutes; if (i.date === td) today += i.minutes; });
    return { week, today };
  }
  function myStatus(uid) {
    const nowMs = Date.now(), e = openEntry(uid), b = e ? openBreak(e.id) : null, w = weekMinutes(uid, nowMs), today = ymdOf(nowMs);
    const shifts = q('SELECT id,date,start,end,label,notes FROM emp_shifts WHERE user_id=? AND published=1 AND date>=? AND date<=? ORDER BY date,start').all(uid, today, addDays(today, 14));
    return { clockedIn: !!e, since: e ? e.clock_in : null, onBreak: !!b, breakSince: b ? b.start_at : null, stale: !!e && nowMs - e.clock_in > staleAfter(), todayMin: w.today, weekMin: w.week, shifts, phoneClock: C.phoneClock, overtimeHours: C.overtimeHours, tz: TZ, now: nowMs };
  }
  const selfId = req => { if (typeof req.user.id !== 'number') throw new HttpError(403, 'not_staff', 'Employees only.'); return req.user.id; };
  router.get('/my/status', wrap((req, res) => res.json(myStatus(selfId(req)))));
  router.get('/my/entries', wrap((req, res) => {          // an employee's own recent time entries (no pay rates)
    const uid = selfId(req), nowMs = Date.now(), from = dayMs(addDays(ymdOf(nowMs), -13));
    res.json({ entries: q('SELECT * FROM emp_time WHERE user_id=? AND clock_in>=? ORDER BY clock_in DESC').all(uid, from).map(e => entryInfo(e, nowMs)).map(({ id, date, inTime, outTime, breakMin, minutes, stale }) => ({ id, date, inTime, outTime, breakMin, minutes, stale })), tz: TZ });
  }));
  router.post('/my/clock', wrap((req, res) => {
    const uid = selfId(req), b = req.body || {}, action = ['in', 'out', 'break_start', 'break_end'].includes(b.action) ? b.action : null;
    if (!action) throw bad('bad_action', 'Choose clock in, clock out or break.');
    const source = b.source === 'phone' ? 'phone' : 'pos';
    if (source === 'phone' && !C.phoneClock) throw new HttpError(403, 'phone_clock_off', 'Clocking in from a phone is turned off. Clock in at the POS.');
    clock(uid, action, source); res.json(myStatus(uid));
  }));

  /* ── manager: team and profiles ────────────────── */
  function teamList() {
    const nowMs = Date.now();
    return q("SELECT u.id,u.name,COALESCE(p.profile,u.role) AS role,u.active FROM users u LEFT JOIN pos_profiles p ON p.user_id=u.id ORDER BY u.active DESC,u.id").all().map(u => {
      const p = profileOf(u.id), e = openEntry(u.id), b = e ? openBreak(e.id) : null;
      return { ...u, phone: p.phone, email: p.email, title: p.title, hireDate: p.hire_date, payCents: p.pay_cents, notes: p.notes, perms: permsOf(u.id), clockedIn: !!e, since: e ? e.clock_in : null, onBreak: !!b, stale: !!e && nowMs - e.clock_in > staleAfter() };
    });
  }
  router.get('/emp/team', wrap((req, res) => { needManager(req); res.json({ team: teamList(), perms: PERMS, config: { ...C, tz: TZ } }); }));
  router.put('/emp/profile/:id', wrap((req, res) => {
    needManager(req); const id = Number(req.params.id); needUser(id); const b = req.body || {}; const cur = profileOf(id);
    const phone = b.phone === undefined ? cur.phone : clean(b.phone, 20).replace(/[^\d+()\-\s.]/g, '');
    const email = b.email === undefined ? cur.email : clean(b.email, 80);
    if (email && !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw bad('bad_email', 'That email address does not look right.');
    const hire = b.hireDate === undefined ? cur.hire_date : (b.hireDate === '' ? '' : (isYmd(b.hireDate) ? b.hireDate : null));
    if (hire === null) throw bad('bad_date', 'Enter the hire date as year-month-day.');
    let pay = cur.pay_cents; if (b.payCents !== undefined) { pay = b.payCents; if (!Number.isInteger(pay) || pay < 0 || pay > 100000) throw bad('bad_pay', 'Hourly pay must be from $0 to $1,000.'); }
    let perms = permsOf(id); if (b.perms !== undefined) { if (!Array.isArray(b.perms) || b.perms.some(p => !PERMS.includes(p))) throw bad('bad_perms', 'Unknown permission.'); perms = [...new Set(b.perms)]; }
    q('INSERT INTO emp_profiles(user_id,phone,email,title,hire_date,pay_cents,notes,perms) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET phone=excluded.phone,email=excluded.email,title=excluded.title,hire_date=excluded.hire_date,pay_cents=excluded.pay_cents,notes=excluded.notes,perms=excluded.perms')
      .run(id, phone, email, b.title === undefined ? cur.title : clean(b.title, 40), hire, pay, b.notes === undefined ? cur.notes : clean(b.notes, 300), JSON.stringify(perms));
    audit(req.user.id, 'emp_profile', { id, perms, pay_changed: pay !== cur.pay_cents });
    res.json({ team: teamList() });
  }));

  /* ── manager: timesheet ────────────────────────── */
  function timesheet(r, onlyUser) {
    const nowMs = Date.now(); const out = []; const tot = { minutes: 0, regMin: 0, otMin: 0, costCents: 0 };
    const users = q('SELECT id,name,role,active FROM users ORDER BY id').all().filter(u => !onlyUser || u.id === onlyUser);
    for (const u of users) {
      const rows = q('SELECT * FROM emp_time WHERE user_id=? AND clock_in>=? AND clock_in<? ORDER BY clock_in').all(u.id, r.fromMs, r.toMs).map(e => entryInfo(e, nowMs));
      if (!rows.length) continue;
      const days = new Map(), weeks = new Map(); const pay = profileOf(u.id).pay_cents;
      rows.forEach(e => { if (!days.has(e.date)) days.set(e.date, { date: e.date, minutes: 0, entries: [] }); const d = days.get(e.date); d.minutes += e.minutes; d.entries.push(e); const wk = weekStart(e.date); weeks.set(wk, (weeks.get(wk) || 0) + e.minutes); });
      let minutes = 0, reg = 0, ot = 0; for (const m of weeks.values()) { minutes += m; reg += Math.min(m, C.overtimeHours * 60); ot += Math.max(0, m - C.overtimeHours * 60); }
      const cost = Math.round(reg / 60 * pay + ot / 60 * pay * C.otMult);
      out.push({ userId: u.id, name: u.name, role: u.role, payCents: pay, minutes, regMin: reg, otMin: ot, costCents: cost, openNow: rows.some(e => e.out === null), stale: rows.some(e => e.stale), days: [...days.values()] });
      tot.minutes += minutes; tot.regMin += reg; tot.otMin += ot; tot.costCents += cost;
    }
    return { from: r.from, to: r.to, tz: TZ, overtimeHours: C.overtimeHours, otMult: C.otMult, employees: out, totals: tot };
  }
  router.get('/emp/timesheet', wrap((req, res) => {
    needManager(req); const r = range(req, 93); const uid = req.query.userId ? Number(req.query.userId) : null; const ts = timesheet(r, uid);
    if (req.query.format === 'csv') {
      const h = m => (m / 60).toFixed(2);
      if (req.query.summary === '1') return sendCsv(res, `hours-summary-${r.from}_${r.to}.csv`, ['Employee,Role,Hours,Regular hours,Overtime hours,Hourly rate,Labor cost'].concat(ts.employees.map(e => [e.name, e.role, h(e.minutes), h(e.regMin), h(e.otMin), (e.payCents / 100).toFixed(2), (e.costCents / 100).toFixed(2)].map(csvCell).join(','))));
      return sendCsv(res, `timesheet-${r.from}_${r.to}.csv`, ['Employee,Date,Clock in,Clock out,Break minutes,Paid hours,Source,Note'].concat(ts.employees.flatMap(e => e.days.flatMap(d => d.entries.map(x => [e.name, x.date, x.inTime, x.outTime || 'still in', x.breakMin, h(x.minutes), x.source + (x.manual ? ' (edited)' : ''), x.note].map(csvCell).join(','))))));
    }
    res.json(ts);
  }));
  function entryTimes(b, cur) {
    const date = b.date === undefined && cur ? ymdOf(cur.clock_in) : b.date, inT = b.in === undefined && cur ? hmOf(cur.clock_in) : b.in;
    if (!isYmd(date) || !isHm(inT)) throw bad('bad_time', 'Enter the date and clock-in time.');
    let outT = b.out === undefined && cur && cur.clock_out !== null ? hmOf(cur.clock_out) : b.out;
    const inMs = localToMs(date, inT, TZ); let outMs = null;
    if (outT !== undefined && outT !== null && outT !== '') { if (!isHm(outT)) throw bad('bad_time', 'Enter the clock-out time as hours:minutes.'); outMs = localToMs(date, outT, TZ); if (outMs <= inMs) outMs += 24 * 60 * MIN; if (outMs - inMs > 24 * 60 * MIN) throw bad('bad_time', 'A shift cannot be longer than 24 hours.'); }
    if (inMs > Date.now() + 5 * MIN) throw bad('bad_time', 'The clock-in time is in the future.');
    return { inMs, outMs };
  }
  function overlaps(uid, inMs, outMs, exceptId) {
    const hi = outMs === null ? Number.MAX_SAFE_INTEGER : outMs;
    return q('SELECT id FROM emp_time WHERE user_id=? AND id<>? AND clock_in<? AND COALESCE(clock_out, 9007199254740991)>?').get(uid, exceptId || 0, hi, inMs);
  }
  function breakAdj(b, cur) { const v = b.breakMin === undefined ? (cur ? cur.break_adj_min : 0) : b.breakMin; if (!Number.isInteger(v) || v < 0 || v > 600) throw bad('bad_break', 'Break minutes must be from 0 to 600.'); return v; }
  router.post('/emp/time', wrap((req, res) => {
    needManager(req); const b = req.body || {}; const u = needUser(Number(b.userId)); const { inMs, outMs } = entryTimes(b, null);
    if (outMs === null && openEntry(u.id)) throw new HttpError(409, 'already_clocked_in', `${u.name} is already clocked in.`);
    if (overlaps(u.id, inMs, outMs)) throw new HttpError(409, 'overlap', 'That overlaps another time entry for this person.');
    const r = q("INSERT INTO emp_time(user_id,clock_in,clock_out,source,note,break_adj_min,edited_by,edited_at) VALUES(?,?,?,?,?,?,?,?)").run(u.id, inMs, outMs, 'manager', clean(b.note, 120), breakAdj(b, null), req.user.id, Date.now());
    audit(req.user.id, 'emp_time_add', { entry: Number(r.lastInsertRowid), user: u.id, in: inMs, out: outMs }); res.status(201).json({ ok: true });
  }));
  router.patch('/emp/time/:id', wrap((req, res) => {
    needManager(req); const e = q('SELECT * FROM emp_time WHERE id=?').get(Number(req.params.id)); if (!e) throw new HttpError(404, 'not_found', 'Time entry not found');
    const b = req.body || {}; const t = (b.date !== undefined || b.in !== undefined || b.out !== undefined) ? entryTimes(b, e) : { inMs: e.clock_in, outMs: e.clock_out };
    if (overlaps(e.user_id, t.inMs, t.outMs, e.id)) throw new HttpError(409, 'overlap', 'That overlaps another time entry for this person.');
    if (t.outMs !== null) q('UPDATE emp_breaks SET end_at=? WHERE entry_id=? AND end_at IS NULL').run(Math.min(t.outMs, Date.now()), e.id);
    q('UPDATE emp_time SET clock_in=?, clock_out=?, note=?, break_adj_min=?, edited_by=?, edited_at=? WHERE id=?').run(t.inMs, t.outMs, b.note === undefined ? e.note : clean(b.note, 120), breakAdj(b, e), req.user.id, Date.now(), e.id);
    audit(req.user.id, 'emp_time_edit', { entry: e.id, user: e.user_id, from: [e.clock_in, e.clock_out], to: [t.inMs, t.outMs] }); res.json({ ok: true });
  }));
  router.delete('/emp/time/:id', wrap((req, res) => {
    needManager(req); const e = q('SELECT * FROM emp_time WHERE id=?').get(Number(req.params.id)); if (!e) throw new HttpError(404, 'not_found', 'Time entry not found');
    q('DELETE FROM emp_breaks WHERE entry_id=?').run(e.id); q('DELETE FROM emp_time WHERE id=?').run(e.id);
    audit(req.user.id, 'emp_time_delete', { entry: e.id, user: e.user_id, in: e.clock_in, out: e.clock_out }); res.json({ ok: true });
  }));

  /* ── manager: schedule ─────────────────────────── */
  const shiftOut = s => ({ id: s.id, userId: s.user_id, date: s.date, start: s.start, end: s.end, label: s.label, notes: s.notes, published: !!s.published });
  function shiftBody(b, cur) {
    const o = { userId: b.userId === undefined && cur ? cur.user_id : b.userId, date: b.date === undefined && cur ? cur.date : b.date, start: b.start === undefined && cur ? cur.start : b.start, end: b.end === undefined && cur ? cur.end : b.end,
      label: b.label === undefined ? (cur ? cur.label : '') : clean(b.label, 40), notes: b.notes === undefined ? (cur ? cur.notes : '') : clean(b.notes, 200) };
    const u = needUser(Number(o.userId)); if (!u.active) throw bad('inactive', 'That person is not active.');
    if (!isYmd(o.date)) throw bad('bad_date', 'Choose a date.'); if (!isHm(o.start) || !isHm(o.end)) throw bad('bad_time', 'Enter start and end times.');
    if (o.end <= o.start) throw bad('bad_time', 'The shift must end after it starts (split overnight shifts into two days).');
    o.userId = u.id; return o;
  }
  const shiftClash = (o, exceptId) => q('SELECT id FROM emp_shifts WHERE user_id=? AND date=? AND id<>? AND start<? AND end>?').get(o.userId, o.date, exceptId || 0, o.end, o.start);
  router.get('/emp/shifts', wrap((req, res) => {
    needManager(req); const r = range(req, 62);
    const rows = q('SELECT * FROM emp_shifts WHERE date>=? AND date<=? ORDER BY date,start,id').all(r.from, r.to).map(shiftOut);
    const hrs = {}; rows.forEach(s => { const [a, b] = [s.start, s.end].map(x => Number(x.slice(0, 2)) * 60 + Number(x.slice(3))); const k = s.userId + '|' + weekStart(s.date); hrs[k] = (hrs[k] || 0) + (b - a); });
    res.json({ from: r.from, to: r.to, shifts: rows, weekly: Object.entries(hrs).map(([k, m]) => ({ userId: Number(k.split('|')[0]), week: k.split('|')[1], minutes: m, over: m > C.overtimeHours * 60 })), overtimeHours: C.overtimeHours });
  }));
  router.post('/emp/shifts', wrap((req, res) => {
    needManager(req); const o = shiftBody(req.body || {}, null); if (shiftClash(o)) throw new HttpError(409, 'shift_overlap', 'That person already has an overlapping shift that day.');
    const r = q('INSERT INTO emp_shifts(user_id,date,start,end,label,notes) VALUES(?,?,?,?,?,?)').run(o.userId, o.date, o.start, o.end, o.label, o.notes); audit(req.user.id, 'shift_add', { id: Number(r.lastInsertRowid), ...o });
    res.status(201).json({ shift: shiftOut(q('SELECT * FROM emp_shifts WHERE id=?').get(Number(r.lastInsertRowid))) });
  }));
  router.patch('/emp/shifts/:id', wrap((req, res) => {
    needManager(req); const cur = q('SELECT * FROM emp_shifts WHERE id=?').get(Number(req.params.id)); if (!cur) throw new HttpError(404, 'not_found', 'Shift not found');
    const o = shiftBody(req.body || {}, cur); if (shiftClash(o, cur.id)) throw new HttpError(409, 'shift_overlap', 'That person already has an overlapping shift that day.');
    q('UPDATE emp_shifts SET user_id=?,date=?,start=?,end=?,label=?,notes=?,published=0 WHERE id=?').run(o.userId, o.date, o.start, o.end, o.label, o.notes, cur.id); audit(req.user.id, 'shift_edit', { id: cur.id, ...o });
    res.json({ shift: shiftOut(q('SELECT * FROM emp_shifts WHERE id=?').get(cur.id)) });      // an edited shift goes back to draft so staff are not shown a change nobody has approved
  }));
  router.delete('/emp/shifts/:id', wrap((req, res) => {
    needManager(req); const cur = q('SELECT * FROM emp_shifts WHERE id=?').get(Number(req.params.id)); if (!cur) throw new HttpError(404, 'not_found', 'Shift not found');
    q('DELETE FROM emp_shifts WHERE id=?').run(cur.id); audit(req.user.id, 'shift_delete', { id: cur.id, user: cur.user_id, date: cur.date }); res.json({ ok: true });
  }));
  router.post('/emp/shifts/publish', wrap((req, res) => {
    needManager(req); const b = req.body || {}; if (!isYmd(b.from) || !isYmd(b.to) || b.from > b.to) throw bad('bad_range', 'Choose the dates to publish.');
    const r = q('UPDATE emp_shifts SET published=1 WHERE date>=? AND date<=? AND published=0').run(b.from, b.to); audit(req.user.id, 'shift_publish', { from: b.from, to: b.to, n: Number(r.changes) }); res.json({ published: Number(r.changes) });
  }));
  router.post('/emp/shifts/copy-week', wrap((req, res) => {
    needManager(req); const b = req.body || {}; if (!isYmd(b.fromWeek) || !isYmd(b.toWeek)) throw bad('bad_date', 'Choose the weeks to copy between.');
    const a = weekStart(b.fromWeek), z = weekStart(b.toWeek); if (a === z) throw bad('same_week', 'Choose a different week to copy into.');
    const off = Math.round((Date.parse(z) - Date.parse(a)) / 86400000); let n = 0, skipped = 0;
    q('SELECT s.* FROM emp_shifts s JOIN users u ON u.id=s.user_id WHERE u.active=1 AND s.date>=? AND s.date<?').all(a, addDays(a, 7)).forEach(s => {
      const o = { userId: s.user_id, date: addDays(s.date, off), start: s.start, end: s.end, label: s.label, notes: s.notes };
      if (shiftClash(o)) { skipped++; return; } q('INSERT INTO emp_shifts(user_id,date,start,end,label,notes) VALUES(?,?,?,?,?,?)').run(o.userId, o.date, o.start, o.end, o.label, o.notes); n++;
    });
    audit(req.user.id, 'shift_copy', { from: a, to: z, n }); res.json({ copied: n, skipped });
  }));

  /* ── manager: performance by employee ──────────── */
  router.get('/emp/performance', wrap((req, res) => {
    needManager(req); const r = range(req, 366); const nowMs = Date.now();
    const hours = {}; timesheet(r).employees.forEach(e => { hours[e.userId] = e.minutes; });
    const rows = q('SELECT id,name,role FROM users ORDER BY id').all().map(u => ({ userId: u.id, name: u.name, role: u.role, tabs: 0, sales: 0, avgTab: 0, tips: 0, cardTips: 0, discounts: 0, voidedItems: 0, voidedTabs: 0, refunds: 0, refundCents: 0, hoursMin: hours[u.id] || 0, salesPerHour: 0 }));
    const by = Object.fromEntries(rows.map(x => [x.userId, x]));
    q("SELECT id, created_by FROM tabs WHERE status='paid' AND closed_at>=? AND closed_at<?").all(r.fromMs, r.toMs).forEach(t => { const x = by[t.created_by]; if (x) { x.tabs++; x.sales += tabTotals(t.id).total; } });
    q("SELECT created_by, method, tip_cents FROM payments WHERE status='succeeded' AND created_at>=? AND created_at<?").all(r.fromMs, r.toMs).forEach(p => { const x = by[p.created_by]; if (x) { x.tips += p.tip_cents; if (p.method === 'card') x.cardTips += p.tip_cents; } });
    q('SELECT created_by FROM adjustments WHERE removed=0 AND loyalty_points=0 AND created_at>=? AND created_at<?').all(r.fromMs, r.toMs).forEach(a => { const x = by[a.created_by]; if (x) x.discounts++; });
    q("SELECT user_id, action FROM audit WHERE action IN ('item_void','tab_void') AND ts>=? AND ts<?").all(r.fromMs, r.toMs).forEach(a => { const x = by[a.user_id]; if (x) { if (a.action === 'item_void') x.voidedItems++; else x.voidedTabs++; } });
    q('SELECT created_by, amount_cents FROM refunds WHERE created_at>=? AND created_at<?').all(r.fromMs, r.toMs).forEach(f => { const x = by[f.created_by]; if (x) { x.refunds++; x.refundCents += f.amount_cents; } });
    rows.forEach(x => { x.avgTab = x.tabs ? Math.round(x.sales / x.tabs) : 0; x.salesPerHour = x.hoursMin >= 30 ? Math.round(x.sales / (x.hoursMin / 60)) : 0; });
    const list = rows.filter(x => x.tabs || x.tips || x.discounts || x.voidedItems || x.voidedTabs || x.refunds || x.hoursMin);
    if (req.query.format === 'csv') { const m = c => (c / 100).toFixed(2); return sendCsv(res, `employee-performance-${r.from}_${r.to}.csv`, ['Employee,Tabs,Sales,Average tab,Tips,Discounts given,Items voided,Tabs voided,Refunds,Refunded amount,Hours,Sales per hour'].concat(list.map(x => [x.name, x.tabs, m(x.sales), m(x.avgTab), m(x.tips), x.discounts, x.voidedItems, x.voidedTabs, x.refunds, m(x.refundCents), (x.hoursMin / 60).toFixed(2), m(x.salesPerHour)].map(csvCell).join(',')))); }
    res.json({ from: r.from, to: r.to, tz: TZ, employees: list, now: nowMs });
  }));

  return { has, perms: permsOf, PERMS, status: myStatus, config: { ...C, tz: TZ } };
}

module.exports = { setupEmployees, PERMS };
