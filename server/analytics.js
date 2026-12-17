'use strict';
/**
 * Analytics for the Ideal POS (ANALYTICS=on): best sellers and item mix, busy times, customers and loyalty,
 * and an anonymous online-ordering funnel counted from the guest menu page.
 * Item, time and customer numbers come from the POS database (paid tabs). The funnel comes from small
 * anonymous counters the guest page sends (no names, phones or cart contents are stored).
 */
const { zoneParts, localToMs } = require('./reservations');

const FUNNEL = ['visit', 'item_add', 'checkout_start', 'order_placed'];

function setupAnalytics({ db, router, wrap, needManager, bad, HttpError, tz, tabTotals, MENU, MENU_BY_ID, getLoyalty }) {
  const q = sql => db.prepare(sql);
  const TZ = (() => { try { zoneParts(Date.now(), tz); return tz; } catch (e) { return 'America/New_York'; } })();
  db.exec(`
    CREATE TABLE IF NOT EXISTS an_events(day TEXT NOT NULL, event TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(day, event));
    CREATE TABLE IF NOT EXISTS an_seen(day TEXT NOT NULL, event TEXT NOT NULL, sid TEXT NOT NULL, PRIMARY KEY(day, event, sid));
  `);

  const p2 = n => String(n).padStart(2, '0');
  const ymdOf = ms => { const z = zoneParts(ms, TZ); return `${z.year}-${p2(z.month)}-${p2(z.day)}`; };
  const isYmd = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
  const addDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const dowOf = ymd => (new Date(ymd + 'T12:00:00Z').getUTCDay() + 6) % 7;      // Monday = 0
  const csvCell = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const sendCsv = (res, name, lines) => { res.set('Content-Type', 'text/csv; charset=utf-8'); res.set('Content-Disposition', `attachment; filename="${name}"`); res.send('﻿' + lines.join('\r\n') + '\r\n'); };
  const m2 = c => (c / 100).toFixed(2);
  function range(req) {
    const today = ymdOf(Date.now());
    const to = isYmd(req.query.to) ? req.query.to : today;
    const from = isYmd(req.query.from) ? req.query.from : addDays(to, -29);
    if (from > to) throw bad('bad_range', 'The start date must be before the end date.');
    if ((Date.parse(to) - Date.parse(from)) / 86400000 > 400) throw bad('bad_range', 'Choose a range of 400 days or less.');
    return { from, to, fromMs: localToMs(from, '00:00', TZ), toMs: localToMs(addDays(to, 1), '00:00', TZ), days: Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1 };
  }
  const paidTabs = r => q("SELECT id, closed_at, loyalty_phone FROM tabs WHERE status='paid' AND closed_at>=? AND closed_at<?").all(r.fromMs, r.toMs);
  const catOf = id => (MENU_BY_ID[id] && MENU_BY_ID[id].cat) || 'other';

  /* ── public: anonymous funnel counters from the guest page ── */
  function mountPublic() {
    const hits = new Map();
    router.get('/analytics/config', (req, res) => res.json({ enabled: true }));
    router.post('/analytics/event', wrap((req, res) => {
      const now = Date.now(), ip = req.ip || '-'; let h = hits.get(ip); if (!h || now - h.t > 60000) { h = { t: now, n: 0 }; hits.set(ip, h); }
      if (++h.n > 120) return res.status(429).json({ error: 'slow_down' });
      if (hits.size > 5000) { for (const [k, v] of hits) if (now - v.t > 60000) hits.delete(k); }
      const b = req.body || {}, ev = b.event, sid = typeof b.sid === 'string' ? b.sid : '';
      if (!FUNNEL.includes(ev) || !/^[A-Za-z0-9]{8,32}$/.test(sid)) return res.status(400).json({ error: 'bad_event' });
      const day = ymdOf(now);
      q('INSERT INTO an_events(day,event,n) VALUES(?,?,1) ON CONFLICT(day,event) DO UPDATE SET n=n+1').run(day, ev);
      q('INSERT OR IGNORE INTO an_seen(day,event,sid) VALUES(?,?,?)').run(day, ev, sid);
      if (Math.random() < 0.01) { const old = addDays(day, -430); q('DELETE FROM an_events WHERE day<?').run(old); q('DELETE FROM an_seen WHERE day<?').run(old); }
      res.json({ ok: true });
    }));
  }

  /* ── manager reports ───────────────────────────── */
  function mountAdmin() {
    // Best sellers and item mix. Item sales are before discounts and tax.
    router.get('/analytics/items', wrap((req, res) => {
      needManager(req, 'reports'); const r = range(req); const tabs = paidTabs(r);
      const items = new Map(), cats = new Map(), pairs = new Map(), tabCount = tabs.length; let gross = 0;
      const lines = q("SELECT menu_id, name, unit_cents, qty FROM tab_items WHERE tab_id=? AND status='active'");
      tabs.forEach(t => {
        const rows = lines.all(t.id), seen = new Set();
        rows.forEach(l => {
          const key = l.menu_id; if (!items.has(key)) items.set(key, { menuId: key, name: l.name, cat: catOf(key), qty: 0, revenue: 0, tabs: 0 });
          const it = items.get(key); it.qty += l.qty; it.revenue += l.qty * l.unit_cents; it.name = l.name; gross += l.qty * l.unit_cents;
          if (!seen.has(key)) { seen.add(key); it.tabs++; }
        });
        const ids = [...seen].slice(0, 20).sort((a, b) => a - b);
        for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) { const k = ids[i] + '|' + ids[j]; pairs.set(k, (pairs.get(k) || 0) + 1); }
      });
      const list = [...items.values()].sort((a, b) => b.revenue - a.revenue || b.qty - a.qty).map(x => ({ ...x, share: gross ? Math.round(x.revenue / gross * 1000) / 10 : 0 }));
      list.forEach(x => { const c = cats.get(x.cat) || { cat: x.cat, qty: 0, revenue: 0 }; c.qty += x.qty; c.revenue += x.revenue; cats.set(x.cat, c); });
      const sold = new Set(list.map(x => x.menuId));
      const unsold = MENU.filter(m => !sold.has(m.id)).map(m => ({ menuId: m.id, name: (m.name && (m.name.en || m.name)) || String(m.id), cat: m.cat }));
      const nameOf = id => (items.get(id) && items.get(id).name) || (MENU_BY_ID[id] && MENU_BY_ID[id].name && MENU_BY_ID[id].name.en) || String(id);
      const topPairs = [...pairs.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([k, n]) => { const [a, b] = k.split('|').map(Number); return { a: nameOf(a), b: nameOf(b), tabs: n, pct: tabCount ? Math.round(n / tabCount * 1000) / 10 : 0 }; });
      const out = { from: r.from, to: r.to, tz: TZ, tabs: tabCount, gross, items: list, categories: [...cats.values()].sort((a, b) => b.revenue - a.revenue).map(c => ({ ...c, share: gross ? Math.round(c.revenue / gross * 1000) / 10 : 0 })), unsold, pairs: topPairs };
      if (req.query.format === 'csv') return sendCsv(res, `items-${r.from}_${r.to}.csv`, ['Item,Category,Quantity,Sales before tax and discounts,Share %,Tabs containing it'].concat(list.map(x => [x.name, x.cat, x.qty, m2(x.revenue), x.share, x.tabs].map(csvCell).join(','))));
      res.json(out);
    }));

    // Busy times: tabs and sales by weekday and hour in the café time zone.
    router.get('/analytics/times', wrap((req, res) => {
      needManager(req, 'reports'); const r = range(req); const tabsM = Array.from({ length: 7 }, () => Array(24).fill(0)), salesM = Array.from({ length: 7 }, () => Array(24).fill(0));
      paidTabs(r).forEach(t => { const z = zoneParts(t.closed_at, TZ), d = dowOf(`${z.year}-${p2(z.month)}-${p2(z.day)}`); tabsM[d][z.hour]++; salesM[d][z.hour] += tabTotals(t.id).total; });
      const dowDays = Array(7).fill(0); for (let i = 0; i < r.days; i++) dowDays[dowOf(addDays(r.from, i))]++;
      const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, tabs: tabsM.reduce((s, row) => s + row[h], 0), sales: salesM.reduce((s, row) => s + row[h], 0) }));
      const byDow = tabsM.map((row, d) => ({ dow: d, days: dowDays[d], tabs: row.reduce((s, x) => s + x, 0), sales: salesM[d].reduce((s, x) => s + x, 0) }));
      byHour.forEach(x => { x.avgTab = x.tabs ? Math.round(x.sales / x.tabs) : 0; }); byDow.forEach(x => { x.avgDaySales = x.days ? Math.round(x.sales / x.days) : 0; x.avgDayTabs = x.days ? Math.round(x.tabs / x.days * 10) / 10 : 0; });
      let peak = null; byHour.forEach(x => { if (x.tabs && (!peak || x.tabs > peak.tabs)) peak = x; }); let bestDay = null; byDow.forEach(x => { if (x.tabs && (!bestDay || x.avgDaySales > bestDay.avgDaySales)) bestDay = x; });
      if (req.query.format === 'csv') { const names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']; return sendCsv(res, `busy-times-${r.from}_${r.to}.csv`, ['Weekday,Hour,Tabs,Sales'].concat(tabsM.flatMap((row, d) => row.map((n, h) => n ? [names[d], `${p2(h)}:00`, n, m2(salesM[d][h])].map(csvCell).join(',') : null).filter(Boolean)))); }
      res.json({ from: r.from, to: r.to, tz: TZ, days: r.days, tabs: tabsM, sales: salesM, byHour, byDow, peakHour: peak && peak.hour, bestDow: bestDay && bestDay.dow });
    }));

    // Customers and loyalty: members attached to paid tabs.
    router.get('/analytics/customers', wrap((req, res) => {
      needManager(req, 'reports'); const r = range(req); const tabs = paidTabs(r), loy = getLoyalty();
      const byPhone = new Map(); let memberSales = 0, guestSales = 0, memberTabs = 0;
      tabs.forEach(t => { const total = tabTotals(t.id).total; if (t.loyalty_phone) { memberTabs++; memberSales += total; const m = byPhone.get(t.loyalty_phone) || { phone: t.loyalty_phone, visits: 0, spend: 0 }; m.visits++; m.spend += total; byPhone.set(t.loyalty_phone, m); } else guestSales += total; });
      const first = q("SELECT MIN(closed_at) AS f FROM tabs WHERE status='paid' AND loyalty_phone=?"); let fresh = 0, returning = 0, repeat = 0;
      byPhone.forEach(m => { const f = first.get(m.phone).f; if (f >= r.fromMs) fresh++; else returning++; if (m.visits >= 2) repeat++; });
      const top = [...byPhone.values()].sort((a, b) => b.spend - a.spend).slice(0, 10).map(m => { let name = ''; try { name = loy ? loy.lookup(m.phone).name : ''; } catch (e) { /* member removed */ } return { name: name || '', phoneLast4: String(m.phone).slice(-4), visits: m.visits, spend: m.spend }; });
      const le = q("SELECT COALESCE(SUM(loyalty_points),0) AS pts FROM tabs WHERE status='paid' AND closed_at>=? AND closed_at<?").get(r.fromMs, r.toMs).pts;
      const lr = q('SELECT COALESCE(SUM(value),0) AS a, COUNT(*) AS n, COALESCE(SUM(loyalty_points),0) AS pts FROM adjustments WHERE loyalty_points>0 AND removed=0 AND created_at>=? AND created_at<?').get(r.fromMs, r.toMs);
      const unique = byPhone.size, out = { from: r.from, to: r.to, tz: TZ, tabs: tabs.length, memberTabs, memberShare: tabs.length ? Math.round(memberTabs / tabs.length * 1000) / 10 : 0, members: unique, newMembers: fresh, returningMembers: returning, repeatMembers: repeat, repeatRate: unique ? Math.round(repeat / unique * 1000) / 10 : 0,
        avgMemberTab: memberTabs ? Math.round(memberSales / memberTabs) : 0, avgGuestTab: tabs.length - memberTabs ? Math.round(guestSales / (tabs.length - memberTabs)) : 0, top, pointsEarned: le, rewardsUsed: lr.n, rewardCents: lr.a, pointsRedeemed: lr.pts, loyaltyOn: !!loy };
      if (req.query.format === 'csv') return sendCsv(res, `customers-${r.from}_${r.to}.csv`, ['Member,Phone last 4,Visits,Spend'].concat(top.map(x => [x.name, x.phoneLast4, x.visits, m2(x.spend)].map(csvCell).join(','))));
      res.json(out);
    }));

    // Online ordering funnel (anonymous counters from the guest page).
    router.get('/analytics/funnel', wrap((req, res) => {
      needManager(req, 'reports'); const r = range(req);
      const ev = q('SELECT day, event, n FROM an_events WHERE day>=? AND day<=?').all(r.from, r.to), seen = q('SELECT day, event, COUNT(*) AS s FROM an_seen WHERE day>=? AND day<=? GROUP BY day, event').all(r.from, r.to);
      const tot = Object.fromEntries(FUNNEL.map(e => [e, { events: 0, sessions: 0 }])), days = {};
      ev.forEach(x => { tot[x.event].events += x.n; (days[x.day] = days[x.day] || {})[x.event] = { events: x.n, sessions: 0 }; });
      seen.forEach(x => { tot[x.event].sessions += x.s; ((days[x.day] = days[x.day] || {})[x.event] = days[x.day][x.event] || { events: 0, sessions: 0 }).sessions = x.s; });
      const s = e => tot[e].sessions, pct = (a, b) => (b ? Math.round(a / b * 1000) / 10 : 0);
      const series = Object.keys(days).sort().map(d => ({ day: d, ...Object.fromEntries(FUNNEL.map(e => [e, (days[d][e] && days[d][e].sessions) || 0])) }));
      const out = { from: r.from, to: r.to, tz: TZ, steps: FUNNEL.map(e => ({ event: e, sessions: s(e), events: tot[e].events })), rates: { browse: pct(s('item_add'), s('visit')), checkout: pct(s('checkout_start'), s('item_add')), complete: pct(s('order_placed'), s('checkout_start')), overall: pct(s('order_placed'), s('visit')) }, abandoned: Math.max(0, s('checkout_start') - s('order_placed')), series };
      if (req.query.format === 'csv') return sendCsv(res, `online-funnel-${r.from}_${r.to}.csv`, ['Day,Visits,Added an item,Started checkout,Placed an order'].concat(series.map(x => [x.day, x.visit, x.item_add, x.checkout_start, x.order_placed].join(','))));
      res.json(out);
    }));
  }
  return { mountPublic, mountAdmin };
}

module.exports = { setupAnalytics, FUNNEL };
