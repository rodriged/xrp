'use strict';

// Query one local calendar day. The client supplies both bounds for DST.
module.exports = function auditPage(db, query, bad) {
  const invalid = () => bad('invalid_filter', 'Check the audit date and filters.');
  function integer(key) {
    const s = query[key];
    if (typeof s !== 'string' || !/^[0-9]+$/.test(s) || !Number.isSafeInteger(+s)) throw invalid();
    return +s;
  }
  const start = integer('start'), end = integer('end');
  if (end <= start || end-start > 26*3600000 || end > 8640000000000000) throw invalid();
  const users = db.prepare('SELECT id,name FROM users ORDER BY name').all();
  const names = new Map(users.map(u => [u.id, u.name]));
  const label = id => id == null ? null : (names.get(id) || '—') + ' #' + id;
  const actions = db.prepare('SELECT DISTINCT action FROM audit WHERE ts>=? AND ts<? ORDER BY action')
    .all(start,end).map(r => r.action);
  const where = ['ts>=?', 'ts<?'], args = [start,end];
  if (query.actor !== undefined) {
    const id = integer('actor');
    if (id) { where.push('user_id=?'); args.push(id); }
    else where.push('user_id IS NULL');
  }
  if (query.action !== undefined) {
    if (typeof query.action !== 'string' || !/^[a-z0-9_]{1,64}$/.test(query.action)) throw invalid();
    where.push('action=?'); args.push(query.action);
  }
  if (query.before !== undefined) { where.push('id<?'); args.push(integer('before')); }
  const rows = db.prepare('SELECT id,ts,user_id,action,detail FROM audit WHERE '+where.join(' AND ')+
    ' ORDER BY id DESC LIMIT 51').all(...args);
  const events = rows.slice(0,50).map(r => {
    let d;
    try { d = JSON.parse(r.detail); } catch { /* older malformed records */ }
    if (!d || typeof d !== 'object') d = {};
    const event = {id:r.id, ts:r.ts, action:r.action, actor:label(r.user_id)};
    if (Number.isSafeInteger(d.approved_by)) event.approver = label(d.approved_by);
    for (const key of ['tab','amount','tip','total']) {
      if (Number.isSafeInteger(d[key])) event[key] = d[key];
    }
    if (r.action === 'discount' && Number.isSafeInteger(d.value)) {
      if (d.mode === 'percent') event.percent = d.value/100;
      if (d.mode === 'amount') event.amount = d.value;
    }
    if (['cash','card','giftcard','paypal','stripe'].includes(d.method)) event.method = d.method;
    if (r.action.startsWith('user_') && Number.isSafeInteger(d.id)) event.subject = label(d.id);
    if (d.pin_changed === true) event.pinChanged = true;
    return event;
  });
  return {events,users,actions,next:rows.length > 50 ? events.at(-1).id : null};
};
