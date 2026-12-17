/* ══════════════════════════════════════════════════════
   Ideal Café — inventory (off unless INVENTORY=on; needs the POS)
   ──────────────────────────────────────────────────────
   Two kinds of stock, which can be mixed:
   • Item counts   — "12 Crispy Tacos left". Each sold unit takes one off.
   • Ingredients   — "Milk 4,000 ml". A recipe says how much of each ingredient one menu item
                     uses; each sale takes that off. Use small whole units (grams, ml, each).
   An item is SOLD OUT when its count is 0 or any recipe ingredient can no longer make one.
   Every change is written to a ledger (sale, receive, waste, adjust, count, return) so the
   report can show usage and waste.

   Where stock comes off:
   • POS tab items — when added; put back when voided.
   • Guest orders  — when the kitchen order reaches the server through Live Sync (once per
     order); put back if the order is cancelled. Guest orders are built by the guest's browser,
     so the item list is trusted the same way the rest of the kitchen order is.
   • Online payments are refused up front (409 sold_out) if an item is out.
   ══════════════════════════════════════════════════════ */

const MAX_QTY = 10_000_000;
const KINDS_IN = ['receive', 'waste', 'adjust'];

function setupInventory({ db, router, wrap, needManager, HttpError, bad, str, intIn, audit, MENU_BY_ID, hooks }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS inv_stock(
      menu_id INTEGER PRIMARY KEY, track INTEGER NOT NULL DEFAULT 1, qty INTEGER NOT NULL DEFAULT 0, low INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS inv_ingredients(
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, unit TEXT NOT NULL DEFAULT 'each',
      qty INTEGER NOT NULL DEFAULT 0, low INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS inv_recipe(
      menu_id INTEGER NOT NULL, ingredient_id INTEGER NOT NULL, amount INTEGER NOT NULL,
      PRIMARY KEY(menu_id, ingredient_id));
    CREATE TABLE IF NOT EXISTS inv_ledger(
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL,
      menu_id INTEGER, ingredient_id INTEGER, delta INTEGER NOT NULL, ref TEXT, reason TEXT, user_id TEXT);
    CREATE TABLE IF NOT EXISTS inv_orders(
      ref TEXT PRIMARY KEY, at INTEGER NOT NULL, state TEXT NOT NULL, deltas TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_invl_at ON inv_ledger(at);
  `);
  const q = sql => db.prepare(sql);
  const now = () => Date.now();
  let depth = 0;      // nested calls (resell -> putBack + sell) join the outer transaction
  const tx = fn => {
    if (depth > 0) return fn();
    db.exec('BEGIN'); depth++;
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch (x) { /* already rolled back */ } throw e; } finally { depth--; }
  };
  const uid = req => (req && req.user ? String(req.user.id) : null);

  /* ── availability ─────────────────────────────── */
  function snapshotAll() {
    const stock = new Map(q('SELECT * FROM inv_stock').all().map(r => [r.menu_id, r]));
    const ings = new Map(q('SELECT * FROM inv_ingredients').all().map(r => [r.id, r]));
    const recipes = new Map();
    q('SELECT * FROM inv_recipe').all().forEach(r => { (recipes.get(r.menu_id) || recipes.set(r.menu_id, []).get(r.menu_id)).push(r); });
    return { stock, ings, recipes };
  }
  // How many more of this item can be made (null = not tracked at all).
  function leftOf(menuId, S) {
    let left = Infinity, lowIng = false;
    const s = S.stock.get(menuId);
    if (s && s.track) left = s.qty;
    (S.recipes.get(menuId) || []).forEach(r => {
      const ing = S.ings.get(r.ingredient_id); if (!ing || !ing.active) return;
      left = Math.min(left, Math.floor(ing.qty / r.amount));
      if (ing.low > 0 && ing.qty <= ing.low) lowIng = true;
    });
    if (left === Infinity) return { left: null, low: false };
    left = Math.max(0, left);
    return { left, low: !!(lowIng || (s && s.track && s.low > 0 && s.qty <= s.low)) };
  }
  function availability() {
    const S = snapshotAll(), out = {}, soldOut = [], lowStock = {};
    Object.keys(MENU_BY_ID).forEach(k => {
      const id = Number(k), r = leftOf(id, S);
      out[id] = r;
      if (r.left === 0) soldOut.push(id); else if (r.low) lowStock[id] = r.left;
    });
    return { byId: out, soldOut: soldOut.sort((a, b) => a - b), lowStock };
  }
  // Which of these {id, qty} lines cannot be served? Returns [{id, name, left}].
  function shortages(lines) {
    const S = snapshotAll(), need = new Map(), short = [];
    (lines || []).forEach(l => { const id = Number(l.id), n = Number(l.qty) || 0; if (MENU_BY_ID[id] && n > 0) need.set(id, (need.get(id) || 0) + n); });
    // ingredient use is shared across lines, so total it up before comparing
    const ingUse = new Map();
    need.forEach((n, id) => (S.recipes.get(id) || []).forEach(r => ingUse.set(r.ingredient_id, (ingUse.get(r.ingredient_id) || 0) + r.amount * n)));
    need.forEach((n, id) => {
      const s = S.stock.get(id); let isShort = false;
      if (s && s.track && s.qty < n) isShort = true;
      (S.recipes.get(id) || []).forEach(r => { const ing = S.ings.get(r.ingredient_id); if (ing && ing.active && ing.qty < ingUse.get(r.ingredient_id)) isShort = true; });
      if (isShort) short.push({ id, name: MENU_BY_ID[id].name.en, left: leftOf(id, S).left });
    });
    return short;
  }

  /* ── ledger + stock moves ─────────────────────── */
  function log(kind, menuId, ingId, delta, ref, reason, userId) {
    q('INSERT INTO inv_ledger(at,kind,menu_id,ingredient_id,delta,ref,reason,user_id) VALUES(?,?,?,?,?,?,?,?)').run(now(), kind, menuId || null, ingId || null, delta, ref || null, reason || null, userId || null);
  }
  const moveItem = (id, d) => q('UPDATE inv_stock SET qty=qty+? WHERE menu_id=? AND track=1').run(d, id);
  const moveIng = (id, d) => q('UPDATE inv_ingredients SET qty=qty+? WHERE id=?').run(d, id);

  // Take stock off for a sale. Safe to call twice with the same ref (the second call does nothing).
  function sell(ref, lines) {
    if (!ref) return false;
    return tx(() => {
      if (q('SELECT 1 FROM inv_orders WHERE ref=?').get(ref)) return false;
      const S = snapshotAll(), items = new Map(), ings = new Map();
      (lines || []).forEach(l => {
        const id = Number(l.id), n = Math.floor(Number(l.qty) || 0); if (!MENU_BY_ID[id] || n < 1 || n > 99) return;
        const s = S.stock.get(id); if (s && s.track) items.set(id, (items.get(id) || 0) + n);
        (S.recipes.get(id) || []).forEach(r => { const ing = S.ings.get(r.ingredient_id); if (ing && ing.active) ings.set(r.ingredient_id, (ings.get(r.ingredient_id) || 0) + r.amount * n); });
      });
      items.forEach((n, id) => { moveItem(id, -n); log('sale', id, null, -n, ref); });
      ings.forEach((n, id) => { moveIng(id, -n); log('sale', null, id, -n, ref); });
      q('INSERT INTO inv_orders(ref,at,state,deltas) VALUES(?,?,?,?)').run(ref, now(), 'sold', JSON.stringify({ items: [...items], ings: [...ings] }));
      return items.size + ings.size > 0;
    });
  }
  // Put back what a sale took (void or cancel). Does nothing if it was never sold or already put back.
  function putBack(ref) {
    return tx(() => {
      const o = q('SELECT * FROM inv_orders WHERE ref=?').get(ref);
      if (!o || o.state !== 'sold') return false;
      const d = JSON.parse(o.deltas);
      d.items.forEach(([id, n]) => { moveItem(id, n); log('return', id, null, n, ref); });
      d.ings.forEach(([id, n]) => { moveIng(id, n); log('return', null, id, n, ref); });
      q("UPDATE inv_orders SET state='returned' WHERE ref=?").run(ref);
      return true;
    });
  }
  // Re-sell with a new quantity (a POS line changed): put back, forget, sell again.
  function resell(ref, lines) {
    tx(() => { putBack(ref); q('DELETE FROM inv_orders WHERE ref=?').run(ref); sell(ref, lines); });
  }

  /* ── guest kitchen orders (called by Live Sync) ── */
  function menuIdOf(it) {
    const mid = Number(it && it.menuId);
    if (Number.isInteger(mid) && MENU_BY_ID[mid]) return mid;
    const name = String((it && it.name) || '').trim().toLowerCase();
    if (!name) return 0;
    const m = Object.values(MENU_BY_ID).find(x => x.name.en.toLowerCase() === name);
    return m ? m.id : 0;
  }
  const guestLines = order => (Array.isArray(order.items) ? order.items : []).map(it => ({ id: menuIdOf(it), qty: Math.floor(Number(it && it.qty) || 0) })).filter(l => l.id && l.qty > 0);
  function onKitchenOrder(prev, next) {
    try {
      if (!next || typeof next.id !== 'string' || /^ord_pos/.test(next.id)) return;      // POS tickets were counted when the item was added
      if (next.status === 'cancelled') { if (prev) putBack('order:' + next.id); return; }
      if (!prev) sell('order:' + next.id, guestLines(next));
    } catch (e) { console.error('[Inventory] could not update stock for', next && next.id, e.message); }
  }
  if (hooks) {
    hooks.impl = { availability, shortages, onKitchenOrder, sell, putBack, resell };
  }

  /* ── routes ────────────────────────────────────── */
  const itemRow = (id, S, A) => {
    const m = MENU_BY_ID[id], s = S.stock.get(id), r = A.byId[id] || { left: null, low: false };
    return { menuId: id, name: m.name.en, nameEs: m.name.es, cat: m.cat, tracked: !!(s && s.track), qty: s ? s.qty : 0, low: s ? s.low : 0, left: r.left, state: r.left === 0 ? 'out' : r.low ? 'low' : r.left === null ? 'untracked' : 'ok',
      recipe: (S.recipes.get(id) || []).map(x => ({ ingredientId: x.ingredient_id, amount: x.amount })) };
  };
  function fullState() {
    const S = snapshotAll(), A = availability();
    return {
      items: Object.keys(MENU_BY_ID).map(Number).sort((a, b) => a - b).map(id => itemRow(id, S, A)),
      ingredients: [...S.ings.values()].filter(i => i.active).map(i => ({ id: i.id, name: i.name, unit: i.unit, qty: i.qty, low: i.low, state: i.qty <= 0 ? 'out' : (i.low > 0 && i.qty <= i.low) ? 'low' : 'ok' })),
      soldOut: A.soldOut.length, lowCount: Object.keys(A.lowStock).length,
    };
  }
  router.get('/inventory', wrap((req, res) => res.json(fullState())));

  const needMenu = id => { if (!Number.isInteger(id) || !MENU_BY_ID[id]) throw new HttpError(404, 'not_found', 'Menu item not found'); return id; };
  const qtyIn = (v, min, code) => { const n = Number(v); if (!Number.isInteger(n) || n < min || n > MAX_QTY) throw bad(code || 'bad_qty', 'Enter a whole number.'); return n; };
  const reasonOf = (kind, v) => { const r = str(v, 120); if ((kind === 'waste' || kind === 'adjust') && !r) throw bad('reason_required', 'Enter a reason.'); return r; };

  // Turn counting on/off for an item, set the count and the low-stock level.
  router.put('/inventory/items/:menuId', wrap((req, res) => {
    needManager(req); const id = needMenu(Number(req.params.menuId)), b = req.body || {};
    tx(() => {
      const cur = q('SELECT * FROM inv_stock WHERE menu_id=?').get(id) || { track: 0, qty: 0, low: 0 };
      const track = b.track === undefined ? cur.track : (b.track ? 1 : 0);
      const qty = b.qty === undefined ? cur.qty : qtyIn(b.qty, 0);
      const low = b.low === undefined ? cur.low : qtyIn(b.low, 0);
      q('INSERT INTO inv_stock(menu_id,track,qty,low) VALUES(?,?,?,?) ON CONFLICT(menu_id) DO UPDATE SET track=excluded.track, qty=excluded.qty, low=excluded.low').run(id, track, qty, low);
      if (qty !== cur.qty) log('count', id, null, qty - cur.qty, null, str(b.reason, 120) || 'count set', uid(req));
    });
    audit(req.user.id, 'inv_item_set', { menu: id, track: b.track, qty: b.qty, low: b.low });
    res.json(fullState());
  }));
  router.post('/inventory/items/:menuId/adjust', wrap((req, res) => {
    needManager(req); const id = needMenu(Number(req.params.menuId)), b = req.body || {};
    const kind = KINDS_IN.includes(b.kind) ? b.kind : 'adjust', reason = reasonOf(kind, b.reason);
    let n = Number(b.delta); if (!Number.isInteger(n) || n === 0 || Math.abs(n) > MAX_QTY) throw bad('bad_qty', 'Enter a whole number.');
    if (kind === 'receive') n = Math.abs(n); else if (kind === 'waste') n = -Math.abs(n);
    tx(() => {
      const s = q('SELECT * FROM inv_stock WHERE menu_id=?').get(id);
      if (!s || !s.track) throw new HttpError(409, 'not_tracked', 'Turn on counting for this item first.');
      moveItem(id, n); log(kind, id, null, n, null, reason, uid(req));
    });
    audit(req.user.id, 'inv_item_adjust', { menu: id, kind, delta: n, reason });
    res.json(fullState());
  }));

  const ingName = v => { const n = str(v, 40); if (!n) throw bad('name_required', 'Enter a name.'); if (/[<>]/.test(n)) throw bad('bad_name', 'The name cannot contain < or >.'); return n; };
  const unitOf = v => { const u = str(v, 12) || 'each'; if (/[<>]/.test(u)) throw bad('bad_name', 'The unit cannot contain < or >.'); return u; };
  router.post('/inventory/ingredients', wrap((req, res) => {
    needManager(req); const b = req.body || {};
    const name = ingName(b.name), unit = unitOf(b.unit), qty = b.qty === undefined ? 0 : qtyIn(b.qty, 0), low = b.low === undefined ? 0 : qtyIn(b.low, 0);
    if (q('SELECT 1 FROM inv_ingredients WHERE active=1 AND LOWER(name)=LOWER(?)').get(name)) throw bad('ingredient_exists', 'You already have an ingredient with that name.');
    tx(() => { const r = q('INSERT INTO inv_ingredients(name,unit,qty,low) VALUES(?,?,?,?)').run(name, unit, qty, low); if (qty) log('count', null, Number(r.lastInsertRowid), qty, null, 'opening count', uid(req)); });
    audit(req.user.id, 'inv_ing_add', { name, unit, qty });
    res.status(201).json(fullState());
  }));
  router.patch('/inventory/ingredients/:id', wrap((req, res) => {
    needManager(req); const id = Number(req.params.id), b = req.body || {};
    const cur = q('SELECT * FROM inv_ingredients WHERE id=? AND active=1').get(id); if (!cur) throw new HttpError(404, 'not_found', 'Ingredient not found');
    q('UPDATE inv_ingredients SET name=?, unit=?, low=? WHERE id=?').run(b.name !== undefined ? ingName(b.name) : cur.name, b.unit !== undefined ? unitOf(b.unit) : cur.unit, b.low !== undefined ? qtyIn(b.low, 0) : cur.low, id);
    audit(req.user.id, 'inv_ing_edit', { id });
    res.json(fullState());
  }));
  router.delete('/inventory/ingredients/:id', wrap((req, res) => {
    needManager(req); const id = Number(req.params.id);
    const cur = q('SELECT * FROM inv_ingredients WHERE id=? AND active=1').get(id); if (!cur) throw new HttpError(404, 'not_found', 'Ingredient not found');
    tx(() => { q('UPDATE inv_ingredients SET active=0 WHERE id=?').run(id); q('DELETE FROM inv_recipe WHERE ingredient_id=?').run(id); });   // history stays in the ledger
    audit(req.user.id, 'inv_ing_remove', { id, name: cur.name });
    res.json(fullState());
  }));
  router.post('/inventory/ingredients/:id/adjust', wrap((req, res) => {
    needManager(req); const id = Number(req.params.id), b = req.body || {};
    const cur = q('SELECT * FROM inv_ingredients WHERE id=? AND active=1').get(id); if (!cur) throw new HttpError(404, 'not_found', 'Ingredient not found');
    const kind = KINDS_IN.includes(b.kind) ? b.kind : 'adjust', reason = reasonOf(kind, b.reason);
    let n = Number(b.delta); if (!Number.isInteger(n) || n === 0 || Math.abs(n) > MAX_QTY) throw bad('bad_qty', 'Enter a whole number.');
    if (kind === 'receive') n = Math.abs(n); else if (kind === 'waste') n = -Math.abs(n);
    tx(() => { moveIng(id, n); log(kind, null, id, n, null, reason, uid(req)); });
    audit(req.user.id, 'inv_ing_adjust', { id, kind, delta: n, reason });
    res.json(fullState());
  }));

  // Replace a menu item's recipe. An empty list clears it.
  router.put('/inventory/recipes/:menuId', wrap((req, res) => {
    needManager(req); const id = needMenu(Number(req.params.menuId)); const lines = (req.body || {}).lines;
    if (!Array.isArray(lines) || lines.length > 30) throw bad('bad_recipe', 'A recipe can have up to 30 ingredients.');
    const seen = new Set(), clean = lines.map(l => {
      const ingId = Number(l && l.ingredientId); const ing = q('SELECT id FROM inv_ingredients WHERE id=? AND active=1').get(ingId);
      if (!ing) throw bad('bad_recipe', 'Pick an ingredient from the list.');
      if (seen.has(ingId)) throw bad('bad_recipe', 'An ingredient can only appear once in a recipe.'); seen.add(ingId);
      return [ingId, qtyIn(l.amount, 1, 'bad_recipe')];
    });
    tx(() => { q('DELETE FROM inv_recipe WHERE menu_id=?').run(id); clean.forEach(([i, a]) => q('INSERT INTO inv_recipe(menu_id,ingredient_id,amount) VALUES(?,?,?)').run(id, i, a)); });
    audit(req.user.id, 'inv_recipe_set', { menu: id, lines: clean.length });
    res.json(fullState());
  }));

  router.get('/inventory/ledger', wrap((req, res) => {
    needManager(req); const lim = Math.max(1, Math.min(500, Number(req.query.limit) || 100));
    const rows = q(`SELECT l.*, i.name AS ing_name, i.unit AS ing_unit FROM inv_ledger l LEFT JOIN inv_ingredients i ON i.id=l.ingredient_id ORDER BY l.id DESC LIMIT ?`).all(lim);
    res.json({ entries: rows.map(r => ({ id: r.id, at: r.at, kind: r.kind, delta: r.delta, ref: r.ref, reason: r.reason, what: r.menu_id ? (MENU_BY_ID[r.menu_id] ? MENU_BY_ID[r.menu_id].name.en : `Item ${r.menu_id}`) : (r.ing_name || `Ingredient ${r.ingredient_id}`), unit: r.ingredient_id ? r.ing_unit : '' })) });
  }));

  /* ── report (JSON or CSV) ──────────────────────── */
  const csvCell = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  function report(from, to) {
    const rows = q('SELECT menu_id, ingredient_id, kind, SUM(delta) AS d FROM inv_ledger WHERE at>=? AND at<? GROUP BY menu_id, ingredient_id, kind').all(from, to);
    const S = snapshotAll(), A = availability(), by = new Map();
    const row = (type, id, name, unit, qty) => { const k = type + id; if (!by.has(k)) by.set(k, { type, id, name, unit, onHand: qty, sold: 0, received: 0, waste: 0, adjusted: 0 }); return by.get(k); };
    S.stock.forEach((s, id) => { if (s.track && MENU_BY_ID[id]) row('item', id, MENU_BY_ID[id].name.en, 'each', s.qty); });
    S.ings.forEach(i => { if (i.active) row('ingredient', i.id, i.name, i.unit, i.qty); });
    rows.forEach(r => {
      const t = r.menu_id ? 'item' : 'ingredient', id = r.menu_id || r.ingredient_id; let x = by.get(t + id);
      if (!x) { if (t === 'item' && MENU_BY_ID[id]) x = row('item', id, MENU_BY_ID[id].name.en, 'each', 0); else return; }
      if (r.kind === 'sale') x.sold += -r.d; else if (r.kind === 'return') x.sold -= r.d; else if (r.kind === 'receive') x.received += r.d;
      else if (r.kind === 'waste') x.waste += -r.d; else x.adjusted += r.d;      // adjust and count
    });
    return { from, to, rows: [...by.values()].sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)), soldOut: A.soldOut.map(id => MENU_BY_ID[id].name.en) };
  }
  router.get('/inventory/report', wrap((req, res) => {
    needManager(req); const from = Number(req.query.from), to = Number(req.query.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) throw bad('bad_range', 'Choose a date range.');
    const r = report(from, to);
    if (req.query.format === 'csv') {
      const head = ['Type', 'Name', 'Unit', 'On hand', 'Sold/used', 'Received', 'Waste', 'Adjustments'];
      const lines = [head, ...r.rows.map(x => [x.type, x.name, x.unit, x.onHand, x.sold, x.received, x.waste, x.adjusted])].map(l => l.map(csvCell).join(','));
      res.set('Content-Type', 'text/csv; charset=utf-8'); res.set('Content-Disposition', 'attachment; filename="inventory-report.csv"');
      return res.send('﻿' + lines.join('\r\n') + '\r\n');
    }
    res.json(r);
  }));

  return { availability, shortages, sell, putBack, resell, onKitchenOrder, fullState };
}

module.exports = { setupInventory };
