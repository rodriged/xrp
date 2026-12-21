/* ══════════════════════════════════════════════════════
   Ideal Café — POS API (counter / tablet point of sale)
   ──────────────────────────────────────────────────────
   Backs pos.html. Enabled only when POS_MANAGER_PIN is set in .env.

   • Data lives in SQLite (data/pos.db), using Node's built-in node:sqlite
     (Node 22.13 or newer). All money is integer cents.
   • Prices always come from menu.js on the server, never from the browser.
   • Staff sign in with a PIN. Cashiers can ring up orders and take payments;
     discounts, voids of items already sent to the kitchen, voiding a tab and
     refunds need a manager, either signed in or approving with their PIN.
   • Card payments use Stripe Terminal's server-driven flow on a smart reader.
   • Every sensitive action is written to an audit log.
   ══════════════════════════════════════════════════════ */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const express = require('express');
const { MENU_BY_ID, MENU, SUGAR_LEVELS, SPICE_LEVELS, lineCents, MenuError } = require('./menu');
const { setupInvoices } = require('./invoices');
const { setupDriverRoutes } = require('./delivery');
const { setupInventory } = require('./inventory');
const { setupEmployees } = require('./employees');
const { setupAnalytics } = require('./analytics');
const { zoneParts, localToMs } = require('./reservations');

class HttpError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code; }
}
const bad = (code, msg) => new HttpError(400, code, msg);

const MAX_CENTS = 10_000_000;           // $100,000 sanity cap on any single amount
const access = require('./access.cjs');
const ORDER_TYPES = ['dine-in', 'takeout', 'delivery'];

function mountPos(app, opts = {}) {
  const pinOk = typeof opts.managerPin === 'string' && /^\d{4,8}$/.test(opts.managerPin);
  if (!opts.managerPin) return { enabled: false };
  if (!pinOk) { console.error('POS disabled: POS_MANAGER_PIN must be 4 to 8 digits.'); return { enabled: false }; }

  let DatabaseSync;
  try { ({ DatabaseSync } = require('node:sqlite')); }
  catch { console.error('POS disabled: this needs Node 22.13 or newer (node:sqlite).'); return { enabled: false }; }

  const dbFile = opts.dbFile || path.join(__dirname, 'data', 'pos.db');
  if (dbFile !== ':memory:') fs.mkdirSync(path.dirname(dbFile), { recursive: true });
  const db = new DatabaseSync(dbFile);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users(
      id INTEGER PRIMARY KEY, name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('cashier','manager')),
      salt TEXT NOT NULL, pin_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE IF NOT EXISTS tabs(
      id INTEGER PRIMARY KEY, label TEXT NOT NULL DEFAULT '', table_name TEXT NOT NULL DEFAULT '',
      order_type TEXT NOT NULL DEFAULT 'dine-in', customer TEXT NOT NULL DEFAULT '', phone TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','paid','void')),
      ticket_seq INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at INTEGER NOT NULL,
      closed_at INTEGER, void_reason TEXT, loyalty_phone TEXT, loyalty_points INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS tab_items(
      id INTEGER PRIMARY KEY, tab_id INTEGER NOT NULL REFERENCES tabs(id),
      menu_id INTEGER NOT NULL, name TEXT NOT NULL, unit_cents INTEGER NOT NULL, qty INTEGER NOT NULL,
      sugar TEXT, spice TEXT, note TEXT NOT NULL DEFAULT '', person TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','voided')),
      ticket TEXT, sent_at INTEGER, created_at INTEGER NOT NULL, void_reason TEXT, voided_by INTEGER);
    CREATE TABLE IF NOT EXISTS adjustments(
      id INTEGER PRIMARY KEY, tab_id INTEGER NOT NULL REFERENCES tabs(id),
      mode TEXT NOT NULL CHECK(mode IN ('percent','amount')), value INTEGER NOT NULL,
      reason TEXT NOT NULL, created_by INTEGER, approved_by INTEGER, created_at INTEGER NOT NULL,
      removed INTEGER NOT NULL DEFAULT 0, loyalty_points INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS payments(
      id INTEGER PRIMARY KEY, tab_id INTEGER NOT NULL REFERENCES tabs(id),
      method TEXT NOT NULL CHECK(method IN ('cash','card','giftcard')),
      amount_cents INTEGER NOT NULL, tip_cents INTEGER NOT NULL DEFAULT 0,
      tendered_cents INTEGER, change_cents INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK(status IN ('pending','succeeded','failed','canceled')),
      stripe_pi TEXT, reader_id TEXT, failure TEXT, gift_ref TEXT, idem_key TEXT NOT NULL UNIQUE,
      created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS refunds(
      id INTEGER PRIMARY KEY, payment_id INTEGER NOT NULL REFERENCES payments(id),
      amount_cents INTEGER NOT NULL, reason TEXT NOT NULL, stripe_refund TEXT,
      created_by INTEGER, approved_by INTEGER, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS gift_sales(
      id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, last4 TEXT NOT NULL, amount_cents INTEGER NOT NULL,
      tender TEXT NOT NULL CHECK(tender IN ('cash','external')), user_id INTEGER);
    CREATE TABLE IF NOT EXISTS audit(
      id INTEGER PRIMARY KEY, ts INTEGER NOT NULL, user_id INTEGER, action TEXT NOT NULL, detail TEXT);
    CREATE INDEX IF NOT EXISTS idx_items_tab ON tab_items(tab_id);
    CREATE INDEX IF NOT EXISTS idx_pay_tab ON payments(tab_id);
  `);

  // Older databases: add the loyalty columns once.
  const hasCol = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === col);
  if (!hasCol('tabs', 'loyalty_phone')) db.exec('ALTER TABLE tabs ADD COLUMN loyalty_phone TEXT');
  if (!hasCol('tabs', 'loyalty_points')) db.exec('ALTER TABLE tabs ADD COLUMN loyalty_points INTEGER NOT NULL DEFAULT 0');
  if (!hasCol('tabs', 'ext_ref')) db.exec('ALTER TABLE tabs ADD COLUMN ext_ref TEXT');   // kitchen:<ticket id> (kiosk/QR pay-at-counter) or online:<payment ref>
  if (!hasCol('tabs', 'fee_cents')) db.exec('ALTER TABLE tabs ADD COLUMN fee_cents INTEGER NOT NULL DEFAULT 0');      // delivery fee
  if (!hasCol('tabs', 'fee_taxable')) db.exec('ALTER TABLE tabs ADD COLUMN fee_taxable INTEGER NOT NULL DEFAULT 0');
  db.exec('CREATE TABLE IF NOT EXISTS pending_online(ref TEXT PRIMARY KEY, data TEXT NOT NULL, created_at INTEGER NOT NULL)');   // online payments started, not yet confirmed
  db.exec('CREATE INDEX IF NOT EXISTS idx_tabs_ext ON tabs(ext_ref)');
  if (!hasCol('tab_items', 'mods')) db.exec("ALTER TABLE tab_items ADD COLUMN mods TEXT NOT NULL DEFAULT '[]'");   // option choices, as English lines
  if (!hasCol('tab_items', 'opts')) db.exec('ALTER TABLE tab_items ADD COLUMN opts TEXT');
  if (!hasCol('adjustments', 'loyalty_points')) db.exec('ALTER TABLE adjustments ADD COLUMN loyalty_points INTEGER NOT NULL DEFAULT 0');

  // Older databases only allowed cash/card and had no gift_ref column: rebuild the payments table once.
  const paySql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='payments'").get().sql;
  if (!paySql.includes("'giftcard'")) {
    const hasRef = /gift_ref/.test(paySql);
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE payments_new(
          id INTEGER PRIMARY KEY, tab_id INTEGER NOT NULL REFERENCES tabs(id),
          method TEXT NOT NULL CHECK(method IN ('cash','card','giftcard')),
          amount_cents INTEGER NOT NULL, tip_cents INTEGER NOT NULL DEFAULT 0,
          tendered_cents INTEGER, change_cents INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL CHECK(status IN ('pending','succeeded','failed','canceled')),
          stripe_pi TEXT, reader_id TEXT, failure TEXT, gift_ref TEXT, idem_key TEXT NOT NULL UNIQUE,
          created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
        INSERT INTO payments_new(id,tab_id,method,amount_cents,tip_cents,tendered_cents,change_cents,status,stripe_pi,reader_id,failure,gift_ref,idem_key,created_by,created_at,updated_at)
          SELECT id,tab_id,method,amount_cents,tip_cents,tendered_cents,change_cents,status,stripe_pi,reader_id,failure,${hasRef ? 'gift_ref' : 'NULL'},idem_key,created_by,created_at,updated_at FROM payments;
        DROP TABLE payments;
        ALTER TABLE payments_new RENAME TO payments;
        CREATE INDEX IF NOT EXISTS idx_pay_tab ON payments(tab_id);`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); db.exec('PRAGMA foreign_keys = ON'); throw e; }
    db.exec('PRAGMA foreign_keys = ON');
    console.log('POS: upgraded the payments table for gift cards.');
  }
  // Online orders: PayPal as a payment method, and a channel (pos | kitchen | online) on every payment.
  const paySql2 = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='payments'").get().sql;
  if (!paySql2.includes("'paypal'")) {
    db.exec('PRAGMA foreign_keys = OFF'); db.exec('BEGIN');
    try {
      db.exec(`
        CREATE TABLE payments_new(
          id INTEGER PRIMARY KEY, tab_id INTEGER NOT NULL REFERENCES tabs(id),
          method TEXT NOT NULL CHECK(method IN ('cash','card','giftcard','paypal')),
          amount_cents INTEGER NOT NULL, tip_cents INTEGER NOT NULL DEFAULT 0,
          tendered_cents INTEGER, change_cents INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL CHECK(status IN ('pending','succeeded','failed','canceled')),
          stripe_pi TEXT, reader_id TEXT, failure TEXT, gift_ref TEXT, idem_key TEXT NOT NULL UNIQUE,
          created_by INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, channel TEXT NOT NULL DEFAULT 'pos');
        INSERT INTO payments_new(id,tab_id,method,amount_cents,tip_cents,tendered_cents,change_cents,status,stripe_pi,reader_id,failure,gift_ref,idem_key,created_by,created_at,updated_at)
          SELECT id,tab_id,method,amount_cents,tip_cents,tendered_cents,change_cents,status,stripe_pi,reader_id,failure,gift_ref,idem_key,created_by,created_at,updated_at FROM payments;
        DROP TABLE payments;
        ALTER TABLE payments_new RENAME TO payments;
        CREATE INDEX IF NOT EXISTS idx_pay_tab ON payments(tab_id);`);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); db.exec('PRAGMA foreign_keys = ON'); throw e; }
    db.exec('PRAGMA foreign_keys = ON');
    // payments taken on the kitchen screen before this upgrade
    db.exec("UPDATE payments SET channel='kitchen' WHERE idem_key LIKE 'kitchen:%' AND idem_key NOT LIKE 'kitchen:%:gift:%'");
    db.exec("UPDATE payments SET channel='online' WHERE idem_key LIKE 'kitchen:%:gift:%'");
    console.log('POS: upgraded the payments table for online orders (PayPal, channels).');
  }
  const gift = opts.giftcards && opts.giftcards.enabled ? opts.giftcards : null;
  const loy = opts.loyalty && opts.loyalty.enabled ? opts.loyalty : null;

  const TAX_BP = Math.round((opts.taxRate || 0) * 10000);      // 0.0875 -> 875 basis points
  const taxOf = cents => Math.floor((cents * TAX_BP + 5000) / 10000);   // integer round-half-up
  const now = () => Date.now();
  const q = (sql) => db.prepare(sql);
  db.exec("CREATE INDEX IF NOT EXISTS audit_ts ON audit(ts)");
  const audit = (userId, action, detail) =>
    q('INSERT INTO audit(ts,user_id,action,detail) VALUES(?,?,?,?)').run(now(), userId || null, action, detail ? JSON.stringify(detail) : null);

  /* ── PINs and sessions ─────────────────────────── */
  const hashPin = (pin, salt) => crypto.scryptSync(pin, salt, 32).toString('hex');
  // Domain separation also prevents older versions authenticating restricted
  // profiles as unrestricted cashiers if the application code is rolled back.
  function staffHash(pin,salt) {
    return hashPin(salt.startsWith('limited-') ? 'limited:'+pin : pin,salt);
  }
  function pinMatches(user, pin) {
    const a = Buffer.from(staffHash(pin, user.salt), 'hex'), b = Buffer.from(user.pin_hash, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  let emp = null;                // set below when EMPLOYEES=on
  let drivers = null;            // set below when DELIVERY=on
  function findUserByPin(pin, role) {
    const users = q('SELECT * FROM users WHERE active=1' + (role ? ' AND role=?' : '')).all(...(role ? [role] : []));
    return users.find(u => pinMatches(u, pin)) || null;
  }
  function createUser(name, role, pin) {
    if (!['manager','cashier','waiter','kitchen'].includes(role)) throw bad('bad_role','Unknown staff role.');
    if (findUserByPin(pin) || (drivers && drivers.driverByPin(pin))) throw bad('pin_in_use', 'That PIN is already used by another staff member.');
    const restricted = ['waiter','kitchen'].includes(role);
    const salt = (restricted ? 'limited-' : '') + crypto.randomBytes(16).toString('hex');
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = q('INSERT INTO users(name,role,salt,pin_hash) VALUES(?,?,?,?)')
        .run(name, restricted ? 'cashier' : role, salt, staffHash(pin,salt));
      const id = Number(r.lastInsertRowid);
      if (restricted) q('INSERT INTO pos_profiles(user_id,profile) VALUES(?,?)').run(id,role);
      db.exec('COMMIT');
      return id;
    } catch (err) { db.exec('ROLLBACK'); throw err; }
  }
  if (q('SELECT COUNT(*) AS n FROM users').get().n === 0) {
    createUser('Manager', 'manager', opts.managerPin);
    console.log('POS: created the first manager account (name "Manager") from POS_MANAGER_PIN.');
  }

  const profiles = access.profiles(db, opts.ownerId ?? process.env.POS_OWNER_ID);
  const {sessions, issue, revoke, touch} = access.sessionsForShift(now);
  const failures = new Map();     // ip -> { n, until }
  function lockedOut(ip) { const f = failures.get(ip); return f && f.until > now(); }
  function noteFailure(ip) {
    const time=now();
    for (const [key,value] of failures) if (value.expires<=time) failures.delete(key);
    const f = failures.get(ip) || { n: 0, until: 0, expires:time+5*60*1000 };
    f.n++; if (f.n >= 8) { f.until = now() + 5 * 60 * 1000; f.n = 0; f.expires=f.until; }
    failures.set(ip, f);
  }

  /* ── totals ────────────────────────────────────── */
  function tabTotals(tabId) {
    const items = q("SELECT unit_cents,qty FROM tab_items WHERE tab_id=? AND status='active'").all(tabId);
    const subtotal = items.reduce((s, i) => s + i.unit_cents * i.qty, 0);
    const adj = q('SELECT mode,value FROM adjustments WHERE tab_id=? AND removed=0').all(tabId);
    const rawDisc = adj.reduce((s, a) => s + (a.mode === 'percent' ? Math.floor((subtotal * a.value + 5000) / 10000) : a.value), 0);
    const discount = Math.min(subtotal, rawDisc);
    const taxable = subtotal - discount;
    const fx = q('SELECT fee_cents, fee_taxable FROM tabs WHERE id=?').get(tabId) || { fee_cents: 0, fee_taxable: 0 };
    const fee = fx.fee_cents || 0;                       // delivery fee (online / kiosk delivery orders)
    const tax = taxOf(taxable + (fx.fee_taxable ? fee : 0));
    const total = taxable + tax + fee;
    const paid = q("SELECT COALESCE(SUM(amount_cents),0) AS n FROM payments WHERE tab_id=? AND status='succeeded'").get(tabId).n;
    const tips = q("SELECT COALESCE(SUM(tip_cents),0) AS n FROM payments WHERE tab_id=? AND status='succeeded'").get(tabId).n;
    const pending = q("SELECT COALESCE(SUM(amount_cents),0) AS n FROM payments WHERE tab_id=? AND status='pending'").get(tabId).n;
    return { subtotal, discount, fee, tax, total, paid, tips, pending, due: Math.max(0, total - paid), payable: Math.max(0, total - paid - pending) };
  }

  db.exec(`CREATE TABLE IF NOT EXISTS refund_attempts(
    request_id TEXT PRIMARY KEY, payment_id INTEGER NOT NULL, amount INTEGER NOT NULL,
    reason TEXT NOT NULL, actor INTEGER NOT NULL, started INTEGER NOT NULL,
    provider_key TEXT NOT NULL, provider_id TEXT, state TEXT NOT NULL DEFAULT 'pending');
    CREATE UNIQUE INDEX IF NOT EXISTS refund_active ON refund_attempts(payment_id) WHERE state='pending';`);
  const pendingRefund = id => q("SELECT request_id,amount,reason,actor FROM refund_attempts WHERE payment_id=? AND state='pending'").get(id);
  const safePay = p => { if (!p) return p; const { gift_ref, idem_key, ...r } = p;
    const attempt = pendingRefund(p.id);
    if (attempt) r.refundPending = attempt; return gift_ref ? { ...r, gift_last4: gift_ref.slice(-4) } : r; };
  const withMods = i => { let m = []; try { m = JSON.parse(i.mods || '[]'); } catch (e) {} let o = null; try { o = i.opts ? JSON.parse(i.opts) : null; } catch (e) {} return { ...i, mods: Array.isArray(m) ? m : [], opts: o }; };
  function tabDetail(tabId) {
    const tab = q('SELECT * FROM tabs WHERE id=?').get(tabId);
    if (!tab) throw new HttpError(404, 'not_found', 'Tab not found');
    return {
      tab,
      items: q('SELECT * FROM tab_items WHERE tab_id=? ORDER BY id').all(tabId).map(withMods),
      adjustments: q('SELECT * FROM adjustments WHERE tab_id=? AND removed=0 ORDER BY id').all(tabId),
      payments: q('SELECT * FROM payments WHERE tab_id=? ORDER BY id').all(tabId).map(safePay),
      refunds: q('SELECT r.* FROM refunds r JOIN payments p ON p.id=r.payment_id WHERE p.tab_id=? ORDER BY r.id').all(tabId),
      totals: tabTotals(tabId),
      loyalty: loy && tab.loyalty_phone ? (() => { try { return loy.lookup(tab.loyalty_phone); } catch (e) { return null; } })() : null,
    };
  }
  function openTab(tabId) {
    const tab = q('SELECT * FROM tabs WHERE id=?').get(tabId);
    if (!tab) throw new HttpError(404, 'not_found', 'Tab not found');
    if (q("SELECT 1 FROM payments WHERE tab_id=? AND status='pending'").get(tabId))
      throw new HttpError(409,'payment_pending','Check the pending card payment before editing this tab.');
    if (tab.status !== 'open') throw new HttpError(409, 'tab_closed', 'This tab is already ' + tab.status + '.');
    return tab;
  }
  function closeIfPaid(tabId) {
    const t = tabTotals(tabId);
    const tab = q('SELECT * FROM tabs WHERE id=?').get(tabId);
    const anyActive = q("SELECT COUNT(*) AS n FROM tab_items WHERE tab_id=? AND status='active'").get(tabId).n > 0;
    if (tab.status === 'open' && anyActive && t.total > 0 && t.due === 0) {
      q("UPDATE tabs SET status='paid', closed_at=? WHERE id=?").run(now(), tabId);
      awardLoyalty(tabId);
      ticketPaidInPos(tabId);
    }
  }
  /** Points for a paid tab: per dollar of food after discounts (before tax and tip). Safe to call twice. */
  function awardLoyalty(tabId) {
    const tab = q('SELECT * FROM tabs WHERE id=?').get(tabId);
    if (!loy || !tab || !tab.loyalty_phone) return 0;
    const tt = tabTotals(tabId);
    const pts = loy.earn(tab.loyalty_phone, loy.pointsFor(tt.subtotal - tt.discount), 'tab-' + tabId, 'POS');
    if (pts > 0) { q('UPDATE tabs SET loyalty_points=? WHERE id=?').run(pts, tabId); audit(null, 'loyalty_earn', { tab: tabId, points: pts }); }
    return pts;
  }

  /* ── validation helpers ────────────────────────── */
  const str = (v, max, def = '') => (typeof v === 'string' ? v.trim().slice(0, max) : def);
  const intIn = (v, min, max, code) => {
    if (!Number.isInteger(v) || v < min || v > max) throw bad(code || 'bad_number', `${code || 'value'} must be a whole number from ${min} to ${max}`);
    return v;
  };

  /* ── router ────────────────────────────────────── */
  const router = express.Router();
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  router.post('/login', wrap((req, res) => {
    if (lockedOut(req.ip)) throw new HttpError(429, 'locked', 'Too many wrong PINs. Try again in a few minutes.');
    const pin = str(req.body && req.body.pin, 12);
    let user = /^\d{4,8}$/.test(pin) ? findUserByPin(pin) : null;
    if (!user && drivers && /^\d{4,8}$/.test(pin)) { const d = drivers.driverByPin(pin); if (d) user = { id: 'd' + d.id, name: d.name, role: 'driver' }; }
    if (!user) { noteFailure(req.ip); audit(null, 'login_failed', { ip: req.ip }); throw new HttpError(401, 'bad_pin', 'Wrong PIN'); }
    const token = crypto.randomBytes(32).toString('hex');
    user.role = profiles.role(user);
    if (user.salt?.startsWith('limited-') && !['waiter','kitchen'].includes(user.role))
      throw new HttpError(403,'profile_missing','Staff profile unavailable.');
    issue(token,user);
    if (req.body.screen === 'kitchen') sessions.get(token).kitchenOnly = true;
    res.set('Cache-Control','no-store');
    audit(typeof user.id === 'number' ? user.id : null, 'login', user.role === 'driver' ? { driver: user.name } : undefined);
    res.json({ token, user: { id: user.id, name: user.name, role: user.role } });
  }));

  // Analytics (ANALYTICS=on): the anonymous funnel counters are public; the reports below are manager-only.
  let an = null;
  if (opts.analytics && opts.analytics.enabled) {
    an = setupAnalytics({ db, router, wrap, needManager: (...a) => needManager(...a), bad, HttpError, tz: opts.tz || 'America/New_York', tabTotals, MENU, MENU_BY_ID, getLoyalty: () => loy });
    an.mountPublic();
  }

  // Everything below needs a signed-in user.
  function authenticate(req,res,next) {
    const h = req.get('authorization') || '';
    const token = h.startsWith('Bearer ') ? h.slice(7) : '';
    const s = touch(token);
    if (!s) return res.status(401).json({error:'not_signed_in'});
    req.user = {id:s.userId,name:s.name,role:s.role,owner:s.userId===profiles.owner};
    req.token = token;
    res.set('Cache-Control','no-store');
    req.kitchenOnly = !!s.kitchenOnly;
    next();
  }
  router.use(authenticate);
  router.use((req,res,next)=>{
    if (req.kitchenOnly && !(req.method==='POST' && req.path==='/logout'))
      return res.status(403).json({error:'kitchen_session_only'});
    const s=req.user;
    if (!access.allowed(s.role,req.method,req.path) || (s.role==='waiter' && req.body?.force))
      return res.status(403).json({error:'role_denied',message:'This action is unavailable for your role.'});
    next();
  });

  /** A manager must approve. Returns the approving manager's id. */
  function approver(req, perm) {
    if (req.user.role === 'manager') return req.user.id;
    if (perm && emp && emp.has(req.user.id, perm)) return req.user.id;      // a cashier a manager has trusted with this
    const pin = str(req.body && req.body.managerPin, 12);
    if (!/^\d{4,8}$/.test(pin)) throw new HttpError(403, 'manager_approval_required', 'A manager must approve this.');
    if (lockedOut(req.ip)) throw new HttpError(429, 'locked', 'Too many wrong PINs. Try again in a few minutes.');
    const m = findUserByPin(pin, 'manager');
    if (!m) { noteFailure(req.ip); audit(req.user.id, 'approval_failed'); throw new HttpError(403, 'manager_approval_required', 'That manager PIN was not accepted.'); }
    return m.id;
  }
  const needManager = (req, perm) => { if (req.user.role === 'manager' || (perm && emp && emp.has(req.user.id, perm))) return; throw new HttpError(403, 'manager_only', 'Managers only.'); };

  router.post('/logout', (req, res) => { sessions.delete(req.token); audit(req.user.id, 'logout'); res.json({ ok: true }); });
  router.get('/me', (req, res) => res.json({
    user: req.user, venueName: opts.venueName || 'Café', taxRate: TAX_BP / 10000,
    giftCards: !!gift, delivery: !!drivers, employees: !!emp, analytics: !!an, perms: emp && typeof req.user.id === 'number' ? emp.perms(req.user.id) : [], inventory: !!stock, invoices: !!opts.invoices && !!opts.invoices.enabled, loyalty: loy ? { rewardPoints: loy.rewardPoints, rewardCents: loy.rewardCents, pointsPerDollar: loy.pointsPerDollar } : null, kitchen: !!opts.kitchen, cardEnabled: !!opts.stripe, textReceipts: !!opts.sendSms, testMode: !!opts.testMode,
  }));
  router.get('/menu', (req, res) => res.json({ items: MENU, sugarLevels: SUGAR_LEVELS, spiceLevels: SPICE_LEVELS }));

  /* ── tabs ──────────────────────────────────────── */
  router.get('/tabs', wrap((req, res) => {
    const status = ['open', 'paid', 'void'].includes(req.query.status) ? req.query.status : 'open';
    const lim = status === 'open' ? 200 : 50;
    const rows = q('SELECT * FROM tabs WHERE status=? ORDER BY ' + (status === 'open' ? 'id' : 'closed_at DESC, id DESC') + ' LIMIT ?').all(status, lim);
    res.json({ tabs: rows.map(t => ({ ...t, totals: tabTotals(t.id) })) });
  }));

  router.post('/tabs', wrap((req, res) => {
    const b = req.body || {};
    const orderType = ORDER_TYPES.includes(b.orderType) ? b.orderType : 'dine-in';
    const r = q('INSERT INTO tabs(label,table_name,order_type,customer,phone,created_by,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(str(b.label, 40), str(b.table, 30), orderType, str(b.customer, 60), str(b.phone, 30), req.user.id, now());
    const id = Number(r.lastInsertRowid);
    audit(req.user.id, 'tab_open', { id });
    res.status(201).json(tabDetail(id));
  }));

  router.get('/tabs/:id', wrap((req, res) => res.json(tabDetail(Number(req.params.id)))));

  router.patch('/tabs/:id', wrap((req, res) => {
    const tab = openTab(Number(req.params.id)); const b = req.body || {};
    q('UPDATE tabs SET label=?, table_name=?, customer=?, phone=?, order_type=? WHERE id=?').run(
      b.label !== undefined ? str(b.label, 40) : tab.label,
      b.table !== undefined ? str(b.table, 30) : tab.table_name,
      b.customer !== undefined ? str(b.customer, 60) : tab.customer,
      b.phone !== undefined ? str(b.phone, 30) : tab.phone,
      ORDER_TYPES.includes(b.orderType) ? b.orderType : tab.order_type, tab.id);
    res.json(tabDetail(tab.id));
  }));

  /* ── items ─────────────────────────────────────── */
  router.post('/tabs/:id/items', wrap((req, res) => {
    const tab = openTab(Number(req.params.id)); const b = req.body || {};
    const m = MENU_BY_ID[b.menuId];
    if (!m) throw bad('unknown_item', 'Unknown menu item');
    const qty = b.qty === undefined ? 1 : intIn(b.qty, 1, 99, 'qty');
    const sugar = m.sugar ? (SUGAR_LEVELS.includes(b.sugar) ? b.sugar : '100%') : null;
    const spice = m.spice ? (SPICE_LEVELS.includes(b.spice) ? b.spice : 'medium') : null;
    if (stock && !b.force) {                                       // refuse sold-out items unless the cashier confirms
      const short = stock.shortages([{ id: m.id, qty }]);
      if (short.length) throw new HttpError(409, 'sold_out', short[0].left ? `Only ${short[0].left} left.` : 'Sold out.');
    }
    let line;                                                        // base price + option groups (checked against the menu)
    try { line = lineCents(m.id, b.opts); } catch (e) { if (e instanceof MenuError) throw bad('bad_options', e.message); throw e; }
    const r = q('INSERT INTO tab_items(tab_id,menu_id,name,unit_cents,qty,sugar,spice,note,person,created_at,mods,opts) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(tab.id, m.id, m.name.en, line.cents, qty, sugar, spice, str(b.note, 120), str(b.person, 30), now(), JSON.stringify(line.mods), Object.keys(line.opts).length ? JSON.stringify(line.opts) : null);
    if (stock) stock.sell('pos:' + Number(r.lastInsertRowid), [{ id: m.id, qty }]);
    res.status(201).json({ id: Number(r.lastInsertRowid), ...tabDetail(tab.id) });
  }));

  function itemOf(tabId, itemId) {
    const it = q('SELECT * FROM tab_items WHERE id=? AND tab_id=?').get(itemId, tabId);
    if (!it || it.status !== 'active') throw new HttpError(404, 'not_found', 'Item not found');
    return it;
  }

  router.patch('/tabs/:id/items/:itemId', wrap((req, res) => {
    const tab = openTab(Number(req.params.id)); const it = itemOf(tab.id, Number(req.params.itemId));
    if (it.sent_at) throw new HttpError(409, 'already_sent', 'This item was already sent to the kitchen. Void it and add it again.');
    const b = req.body || {};
    q('UPDATE tab_items SET qty=?, note=?, person=?, sugar=?, spice=? WHERE id=?').run(
      b.qty !== undefined ? intIn(b.qty, 1, 99, 'qty') : it.qty,
      b.note !== undefined ? str(b.note, 120) : it.note,
      b.person !== undefined ? str(b.person, 30) : it.person,
      it.sugar && SUGAR_LEVELS.includes(b.sugar) ? b.sugar : it.sugar,
      it.spice && SPICE_LEVELS.includes(b.spice) ? b.spice : it.spice, it.id);
    if (stock && b.qty !== undefined) { const n = intIn(b.qty, 1, 99, 'qty'); if (n !== it.qty) stock.resell('pos:' + it.id, [{ id: it.menu_id, qty: n }]); }
    res.json(tabDetail(tab.id));
  }));

  router.post('/tabs/:id/items/:itemId/void', wrap((req, res) => {
    const tab = openTab(Number(req.params.id)); const it = itemOf(tab.id, Number(req.params.itemId));
    const reason = str(req.body && req.body.reason, 120);
    let approved = null;
    if (it.sent_at) {                       // already in the kitchen: a manager must approve and a reason is required
      if (!reason) throw bad('reason_required', 'Enter a reason for voiding an item that was sent.');
      approved = approver(req, 'void');
    }
    q("UPDATE tab_items SET status='voided', void_reason=?, voided_by=? WHERE id=?").run(reason, req.user.id, it.id);
    if (stock) stock.putBack('pos:' + it.id);
    audit(req.user.id, 'item_void', { tab: tab.id, item: it.id, name: it.name, qty: it.qty, sent: !!it.sent_at, approved_by: approved, reason });
    res.json(tabDetail(tab.id));
  }));

  /* ── kitchen handoff ───────────────────────────── */
  function sendNewItems(tab, actor, localOnly=false) {
    const items = q("SELECT * FROM tab_items WHERE tab_id=? AND status='active' AND sent_at IS NULL ORDER BY id").all(tab.id).map(withMods);
    if (!items.length) return null;
    const ticketNo = tab.ticket_seq + 1;
    const orderNum = `#${tab.id}-${ticketNo}`;
    if (opts.kitchen && !localOnly) {
      const t = now();
      const people = Object.create(null);
      items.forEach(i => { if (i.person) (people[i.person] = people[i.person] || []).push({ name: i.name, qty: i.qty }); });
      const unassigned = items.filter(i => !i.person).map(i => ({ name: i.name, qty: i.qty }));
      const ticket = {
        id: `ord_pos${tab.id}_${ticketNo}`, orderNum, status: 'placed', placedAt: t,
        customerName: tab.customer || tab.label || `Tab ${tab.id}`, phone: tab.phone, smsOptIn: false,
        orderType: tab.order_type, table: tab.order_type === 'dine-in' ? tab.table_name : '',
        notes: items.filter(i => i.note).map(i => `${i.name}: ${i.note}`).join('; '),
        items: items.map(i => ({ name: i.name, qty: i.qty, sugar: i.sugar || undefined, spice: i.spice || undefined, removedIngredients: [], ...(i.mods.length ? { mods: i.mods.map(m => m.replace(/ \([+-]\$[\d.]+\)/g, '')) } : {}) })),   // kitchen doesn't need prices
        checkedItems: {},
        total: (items.reduce((s, i) => s + i.unit_cents * i.qty, 0) / 100).toFixed(2),
        payment: 'pos', paid: tab.status==='paid',
      };
      if (Object.keys(people).length) {
        ticket.personOrders = Object.keys(people).map(n => ({ name: n, items: people[n] }));
        if (unassigned.length) ticket.personOrders.push({ name: null, items: unassigned });
      }
      if (!opts.kitchen.upsert([ticket])) throw new HttpError(502, 'kitchen_unavailable', 'Could not reach the kitchen board.');
    } else if (!localOnly) {
      throw new HttpError(409, 'kitchen_unavailable', 'The kitchen board is not connected (Live Sync is off).');
    }
    db.exec('BEGIN');
    try {
      const t = now();
      items.forEach(i => q('UPDATE tab_items SET sent_at=?, ticket=? WHERE id=?').run(t, orderNum, i.id));
      q('UPDATE tabs SET ticket_seq=? WHERE id=?').run(ticketNo, tab.id);
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    audit(actor, 'send_kitchen', { tab: tab.id, ticket: orderNum, items: items.length, local: localOnly });
    return orderNum;
  }

  function markPosTicketsPaid(tab) {
    if (!tab.ticket_seq || !opts.kitchen?.list) return;
    const prefix='ord_pos'+tab.id+'_';
    const updates=opts.kitchen.list().filter(o=>o.payment==='pos' && !o.paid && o.id.startsWith(prefix))
      .map(o=>({...o,paid:true}));
    if (updates.length && !opts.kitchen.upsert(updates))
      throw new HttpError(502,'kitchen_unavailable','Check the kitchen payment display.');
  }

  // A settled tender stays settled even if the board is unavailable.
  // Leave unsent lines eligible for a separate send, never a second charge.
  function handoffAfterPayment(tabId, actor) {
    const tab=q('SELECT * FROM tabs WHERE id=?').get(tabId);
    if (!tab || tab.status==='void') return;
    try {
      if (tab.status==='paid') markPosTicketsPaid(tab);
      sendNewItems(tab,actor);
    } catch {
      audit(actor,'kitchen_send_failed',{tab:tabId});
    }
  }

  router.post('/tabs/:id/send', wrap((req,res)=>{
    const id=Number(req.params.id);
    const saved=q('SELECT * FROM tabs WHERE id=?').get(id);
    const tab=saved?.status==='paid' ? saved : openTab(id);
    if (tab.status==='paid' && q('SELECT 1 FROM refunds r JOIN payments p ON r.payment_id=p.id WHERE p.tab_id=?').get(id))
      throw new HttpError(409,'has_refunds','Check refunded items with the kitchen before sending.');
    const ticket=sendNewItems(tab,req.user.id,tab.status==='open' && !!req.body?.local);
    if (!ticket) throw new HttpError(409,'nothing_to_send','There is nothing new to send.');
    res.json({ticket,...tabDetail(id)});
  }));

  /* ── discounts ─────────────────────────────────── */
  router.post('/tabs/:id/discount', wrap((req, res) => {
    const tab = openTab(Number(req.params.id)); const b = req.body || {};
    const approved = approver(req, 'discount');
    const reason = str(b.reason, 120);
    if (!reason) throw bad('reason_required', 'Enter a reason for the discount.');
    const mode = b.mode === 'amount' ? 'amount' : 'percent';
    const value = mode === 'percent' ? intIn(b.value, 1, 10000, 'value') : intIn(b.value, 1, MAX_CENTS, 'value');   // percent in basis points: 1000 = 10%
    q('INSERT INTO adjustments(tab_id,mode,value,reason,created_by,approved_by,created_at) VALUES(?,?,?,?,?,?,?)')
      .run(tab.id, mode, value, reason, req.user.id, approved, now());
    audit(req.user.id, 'discount', { tab: tab.id, mode, value, reason, approved_by: approved });
    res.status(201).json(tabDetail(tab.id));
  }));

  router.delete('/tabs/:id/discount/:adjId', wrap((req, res) => {
    needManager(req); const tab = openTab(Number(req.params.id));
    const adj = q('SELECT * FROM adjustments WHERE id=? AND tab_id=? AND removed=0').get(Number(req.params.adjId), tab.id);
    q('UPDATE adjustments SET removed=1 WHERE id=? AND tab_id=?').run(Number(req.params.adjId), tab.id);
    if (adj && adj.loyalty_points > 0 && loy && tab.loyalty_phone) loy.credit(tab.loyalty_phone, adj.loyalty_points, `tab-${tab.id} reward removed`, req.user.name, 'return');
    audit(req.user.id, 'discount_removed', { tab: tab.id, adj: Number(req.params.adjId) });
    res.json(tabDetail(tab.id));
  }));

  router.post('/tabs/:id/void', wrap((req, res) => {
    const tab = openTab(Number(req.params.id));
    const approved = approver(req, 'void');
    const reason = str(req.body && req.body.reason, 120);
    if (!reason) throw bad('reason_required', 'Enter a reason for voiding the tab.');
    const t = tabTotals(tab.id);
    if (t.paid > 0 || t.pending > 0) throw new HttpError(409, 'has_payments', 'This tab has payments. Refund them instead.');
    q("UPDATE tabs SET status='void', closed_at=?, void_reason=? WHERE id=?").run(now(), reason, tab.id);
    if (stock) q("SELECT id FROM tab_items WHERE tab_id=? AND status='active'").all(tab.id).forEach(i => stock.putBack('pos:' + i.id));
    if (loy && tab.loyalty_phone) {                    // reward points used on a voided tab go back to the member
      q('SELECT * FROM adjustments WHERE tab_id=? AND removed=0 AND loyalty_points>0').all(tab.id).forEach(a => {
        loy.credit(tab.loyalty_phone, a.loyalty_points, `tab-${tab.id} voided`, req.user.name, 'return');
        q('UPDATE adjustments SET removed=1 WHERE id=?').run(a.id);
      });
    }
    audit(req.user.id, 'tab_void', { tab: tab.id, reason, approved_by: approved });
    res.json(tabDetail(tab.id));
  }));

  // A tab discounted to $0 has nothing to pay; a manager can close it.
  router.post('/tabs/:id/close', wrap((req, res) => {
    const tab = openTab(Number(req.params.id));
    const approved = approver(req, 'closeZero');
    const t = tabTotals(tab.id);
    const anyActive = q("SELECT COUNT(*) AS n FROM tab_items WHERE tab_id=? AND status='active'").get(tab.id).n > 0;
    if (!anyActive || t.total !== 0) throw new HttpError(409, 'not_zero', 'Only a tab with items and nothing left to pay can be closed this way.');
    q("UPDATE tabs SET status='paid', closed_at=? WHERE id=?").run(now(), tab.id);
    handoffAfterPayment(tab.id,req.user.id);
    audit(req.user.id, 'tab_close_zero', { tab: tab.id, approved_by: approved });
    res.json(tabDetail(tab.id));
  }));

  /* ── payments ──────────────────────────────────── */
  function idemKey(b) {
    const k = str(b && b.idem_key, 80);
    if (k !== b.idem_key) throw bad('invalid_key','Use a unique request key up to 80 characters.');
    if (k.length < 8) throw bad('idem_key_required', 'Payment request is missing its unique key.');
    return k;
  }
  const conflict = () => new HttpError(409,'request_conflict','Request changed. Reload the tab and verify the previous transaction.');
  function replay(req, method, key) {
    const p = q('SELECT * FROM payments WHERE idem_key=?').get(key);
    const b = req.body;
    if (!p) {
      if (b.expected_payable!==undefined && tabTotals(Number(req.params.id)).payable!==b.expected_payable) throw conflict();
      return;
    }
    if (p.channel !== 'pos' || p.method !== method || p.tab_id !== Number(req.params.id) ||
        p.created_by !== req.user.id || p.tip_cents !== (b.tip_cents ?? 0) ||
        (p.amount_cents !== b.amount_cents && !(method==='giftcard' && b.amount_cents===undefined)) ||
        (method==='cash' && p.tendered_cents !== (b.tendered_cents ?? p.amount_cents+p.tip_cents)) ||
        (method==='card' && p.reader_id !== str(b.reader_id,80)) ||
        (method==='giftcard' && (!gift || p.gift_ref !== gift.normalizeCode(b.code)))) throw conflict();
    return p;
  }
  function payAmounts(tab, b) {
    const t = tabTotals(tab.id);
    const amount = intIn(b.amount_cents, 1, MAX_CENTS, 'amount_cents');
    const tip = b.tip_cents === undefined ? 0 : intIn(b.tip_cents, 0, MAX_CENTS, 'tip_cents');
    if (amount > t.payable) throw new HttpError(409, 'over_due', `Only ${(t.payable / 100).toFixed(2)} is left to pay on this tab.`);
    return { amount, tip };
  }

  router.post('/tabs/:id/pay/cash', wrap((req, res) => {
    const b = req.body || {};
    const key = idemKey(b);
    const existing = replay(req, 'cash', key);
    if (existing) return res.json({ payment: safePay(existing), ...tabDetail(existing.tab_id) });   // a repeated tap replays the first result, even after the tab closed
    const tab = openTab(Number(req.params.id));
    const { amount, tip } = payAmounts(tab, b);
    const tendered = b.tendered_cents === undefined ? amount + tip : intIn(b.tendered_cents, 1, MAX_CENTS, 'tendered_cents');
    if (tendered < amount + tip) throw bad('tendered_short', 'The cash handed over is less than the amount plus tip.');
    const r = q("INSERT INTO payments(tab_id,method,amount_cents,tip_cents,tendered_cents,change_cents,status,idem_key,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)")
      .run(tab.id, 'cash', amount, tip, tendered, tendered - amount - tip, 'succeeded', key, req.user.id, now(), now());
    closeIfPaid(tab.id);
    handoffAfterPayment(tab.id,req.user.id);
    audit(req.user.id, 'pay_cash', { tab: tab.id, amount, tip, tendered });
    res.status(201).json({ payment: safePay(q('SELECT * FROM payments WHERE id=?').get(Number(r.lastInsertRowid))), ...tabDetail(tab.id) });
  }));

  router.post('/tabs/:id/pay/giftcard', wrap((req, res) => {
    if (!gift) throw new HttpError(503, 'gift_unavailable', 'Gift cards are not turned on (GIFTCARDS=on).');
    const b = req.body || {};
    const key = idemKey(b);
    const existing = replay(req, 'giftcard', key);
    if (existing) return res.json({ payment: safePay(existing), ...tabDetail(existing.tab_id) });   // a repeated tap replays the first result, even after the tab closed
    const tab = openTab(Number(req.params.id));
    if (lockedOut(req.ip)) throw new HttpError(429, 'locked', 'Too many wrong tries. Try again in a few minutes.');
    let card;
    try { card = gift.balance(b.code); }
    catch (e) { if (e.code === 'not_found') noteFailure(req.ip); throw new HttpError(e.status || 400, 'gift_' + (e.code || 'error'), e.message); }
    const t = tabTotals(tab.id);
    const tip = b.tip_cents === undefined ? 0 : intIn(b.tip_cents, 0, MAX_CENTS, 'tip_cents');
    const amount = b.amount_cents === undefined ? Math.min(card.balanceCents - tip, t.payable) : b.amount_cents;
    if (!Number.isInteger(amount) || amount < 1) throw new HttpError(409, 'gift_empty', 'That gift card does not have enough balance for this payment.');
    if (amount > t.payable) throw new HttpError(409, 'over_due', `Only ${(t.payable / 100).toFixed(2)} is left to pay on this tab.`);
    if (amount + tip > card.balanceCents) throw new HttpError(409, 'gift_insufficient', `That gift card only has $${(card.balanceCents / 100).toFixed(2)}.`);
    const norm = gift.normalizeCode(b.code);
    const r = q("INSERT INTO payments(tab_id,method,amount_cents,tip_cents,status,gift_ref,idem_key,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(tab.id, 'giftcard', amount, tip, 'succeeded', norm, key, req.user.id, now(), now());
    const pid = Number(r.lastInsertRowid);
    try { gift.redeem(norm, amount + tip, { ref: `pos-tab-${tab.id}-pay-${pid}`, by: req.user.name }); }
    catch (e) { q('DELETE FROM payments WHERE id=?').run(pid); throw new HttpError(e.status || 409, 'gift_' + (e.code || 'error'), e.message); }
    closeIfPaid(tab.id);
    handoffAfterPayment(tab.id,req.user.id);
    audit(req.user.id, 'pay_giftcard', { tab: tab.id, amount, tip, card: norm.slice(-4) });
    res.status(201).json({ payment: safePay(q('SELECT * FROM payments WHERE id=?').get(pid)), ...tabDetail(tab.id) });
  }));

  router.get('/readers', wrap(async (req, res) => {
    if (!opts.stripe) throw new HttpError(503, 'card_unavailable', 'Card payments are not set up (STRIPE_SECRET_KEY).');
    const list = await opts.stripe.terminal.readers.list({ limit: 20 });
    res.json({ readers: list.data.map(r => ({ id: r.id, label: r.label || r.id, status: r.status, deviceType: r.device_type })) });
  }));

  router.post('/tabs/:id/pay/card', wrap(async (req, res) => {
    if (!opts.stripe) throw new HttpError(503, 'card_unavailable', 'Card payments are not set up (STRIPE_SECRET_KEY).');
    const b = req.body || {};
    const key = idemKey(b);
    const existing = replay(req, 'card', key);
    if (existing) return res.json({ payment: safePay(existing), ...tabDetail(existing.tab_id) });   // a repeated tap replays the first result, even after the tab closed
    const tab = openTab(Number(req.params.id));
    const readerId = str(b.reader_id, 80);
    if (!readerId) throw bad('reader_required', 'Choose a card reader.');
    const { amount, tip } = payAmounts(tab, b);
    // Reserve the amount first so a double tap can't start two charges for the same money.
    const r = q("INSERT INTO payments(tab_id,method,amount_cents,tip_cents,status,reader_id,idem_key,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run(tab.id, 'card', amount, tip, 'pending', readerId, key, req.user.id, now(), now());
    const pid = Number(r.lastInsertRowid);
    try {
      const pi = await opts.stripe.paymentIntents.create({
        amount: amount + tip, currency: 'usd', payment_method_types: ['card_present'], capture_method: 'automatic',
        metadata: { tab_id: String(tab.id), payment_id: String(pid) },
      }, { idempotencyKey: 'pos-' + key });
      q('UPDATE payments SET stripe_pi=?, updated_at=? WHERE id=?').run(pi.id, now(), pid);
      await opts.stripe.terminal.readers.processPaymentIntent(readerId, { payment_intent: pi.id });
    } catch (e) {
      // No reader request is sent until its intent ID has been persisted.
      const current = paymentOf(pid);
      if (!current.stripe_pi) {
        q("UPDATE payments SET status='failed', failure=?, updated_at=? WHERE id=? AND status='pending'")
          .run('Reader request was not started.',now(),pid);
        audit(req.user.id,'pay_card_error',{tab:tab.id,payment:pid});
        return res.status(502).json({error:'card_not_started',message:'Reader was not started. Check the tab before retrying.'});
      }
      audit(req.user.id,'pay_card_uncertain',{tab:tab.id,payment:pid});
      return res.status(202).json({payment:safePay(current), ...tabDetail(tab.id)});
    }
    audit(req.user.id, 'pay_card_started', { tab: tab.id, payment: pid, amount, tip, reader: readerId });
    res.status(201).json({ payment: safePay(q('SELECT * FROM payments WHERE id=?').get(pid)), ...tabDetail(tab.id) });
  }));

  /** Ask Stripe where a pending card payment stands, and record the outcome. */
  async function refreshPayment(p) {
    if (p.method !== 'card' || p.status !== 'pending' || !p.stripe_pi) return p;
    let pi;
    try { pi = await opts.stripe.paymentIntents.retrieve(p.stripe_pi); }
    catch { return paymentOf(p.id); }
    if (pi.id !== p.stripe_pi) return paymentOf(p.id);
    if (pi.status === 'succeeded' && pi.currency === 'usd' && pi.amount_received === p.amount_cents+p.tip_cents) {
      let changed;
      db.exec('BEGIN IMMEDIATE');
      try {
        changed=q("UPDATE payments SET status='succeeded', updated_at=? WHERE id=? AND status='pending'").run(now(),p.id);
        if (changed.changes) audit(p.created_by,'pay_card_succeeded',{tab:p.tab_id,payment:p.id});
        db.exec('COMMIT');
      } catch(e) { db.exec('ROLLBACK'); throw e; }
      closeIfPaid(p.tab_id);
      if (changed.changes) handoffAfterPayment(p.tab_id,p.created_by);
    } else if (pi.status === 'canceled') {
      q("UPDATE payments SET status='canceled', updated_at=? WHERE id=? AND status='pending'").run(now(),p.id);
    }
    return paymentOf(p.id);
  }

  const paymentOf = id => { const p = q('SELECT * FROM payments WHERE id=?').get(id); if (!p) throw new HttpError(404, 'not_found', 'Payment not found'); return p; };

  router.get('/payments/:id', wrap(async (req, res) => {
    const p = await refreshPayment(paymentOf(Number(req.params.id)));
    res.json({ payment: safePay(p), ...tabDetail(p.tab_id) });
  }));

  router.post('/tabs/:id/reconcile', wrap(async (req,res)=>{
    needManager(req);
    const id=Number(req.params.id);
    const tab=tabDetail(id);
    for (const payment of tab.payments.filter(x=>x.status==='pending')) await refreshPayment(payment);
    closeIfPaid(id);
    const current=tabDetail(id).tab;
    if (current.status==='paid') {
      markPosTicketsPaid(current);
      ticketPaidInPos(id,true);
    }
    else if (tab.tab.status==='open' && tab.tab.ext_ref?.startsWith('kitchen:') && opts.kitchen) {
      const ticket=opts.kitchen.list().find(o=>o.id===tab.tab.ext_ref.slice(8));
      if (ticket?.collected?.tabId===id && !ticket.collected.inPos &&
          !q("SELECT 1 FROM payments WHERE tab_id=? AND channel='kitchen' AND status='succeeded'").get(id) &&
          q("SELECT 1 FROM payments WHERE tab_id=? AND channel='kitchen' AND status='canceled'").get(id)) {
        const {collected,...rest}=ticket;
        if (!opts.kitchen.upsert([{...rest,paid:false}])) throw new HttpError(503,'sync_failed','Check kitchen status.');
      }
    }
    audit(req.user.id,'payment_review',{tab:id});
    res.json(tabDetail(id));
  }));

  router.post('/payments/:id/cancel', wrap(async (req, res) => {
    let p = paymentOf(Number(req.params.id));
    if (p.method !== 'card' || p.status !== 'pending') throw new HttpError(409, 'not_pending', 'Only a waiting card payment can be cancelled.');
    if (!p.stripe_pi || !opts.stripe) throw new HttpError(409,'payment_pending','Verify the pending payment before retrying.');
    // Never cancel another transaction on a shared reader.
    try {
      const reader = await opts.stripe.terminal.readers.retrieve(p.reader_id);
      if (reader.action?.process_payment_intent?.payment_intent === p.stripe_pi)
        await opts.stripe.terminal.readers.cancelAction(p.reader_id);
    } catch { /* Confirm using the intent below. */ }
    try { await opts.stripe.paymentIntents.cancel(p.stripe_pi); } catch { /* Outcome unknown. */ }
    p = await refreshPayment(p);
    if (p.status==='pending') throw new HttpError(409,'payment_pending','Cancellation unconfirmed. Check payment before retrying.');
    audit(req.user.id, 'pay_card_cancel', { payment: p.id, status: p.status });
    res.json({ payment: safePay(p), ...tabDetail(p.tab_id) });
  }));

  // Test mode only: pretend a card was tapped on the simulated reader.
  router.post('/payments/:id/simulate', wrap(async (req, res) => {
    if (!opts.testMode) throw new HttpError(403, 'not_test_mode', 'Only available with a Stripe test key.');
    const p = paymentOf(Number(req.params.id));
    await opts.stripe.testHelpers.terminal.readers.presentPaymentMethod(p.reader_id);
    res.json({ ok: true });
  }));

  router.post('/payments/:id/refund', wrap(async (req, res) => {
    const approved = approver(req, 'refund');
    const p = paymentOf(Number(req.params.id)); const b = req.body || {};
    if (p.status !== 'succeeded') throw new HttpError(409, 'not_paid', 'Only a completed payment can be refunded.');
    const reason = str(b.reason, 120);
    if (!reason) throw bad('reason_required', 'Enter a reason for the refund.');
    const refunded = q('SELECT COALESCE(SUM(amount_cents),0) AS n FROM refunds WHERE payment_id=?').get(p.id).n;
    const left = p.amount_cents + p.tip_cents - refunded;
    const amount = intIn(b.amount_cents, 1, MAX_CENTS, 'amount_cents');
    const key=idemKey(b);
    const prior=q('SELECT * FROM refund_attempts WHERE request_id=?').get(key);
    if (prior) {
      if (prior.payment_id!==p.id || prior.amount!==amount || prior.reason!==reason ||
          (prior.actor!==req.user.id && req.user.role!=='manager')) throw conflict();
      if (prior.state==='done') return res.json({payment:safePay(p),...tabDetail(p.tab_id)});
      if (prior.state!=='pending') throw conflict();
    } else if (pendingRefund(p.id) || b.expected_refunded !== refunded) throw conflict();
    if (q('SELECT status FROM tabs WHERE id=?').get(p.tab_id).status!=='paid') throw conflict();
    if (amount > left) throw new HttpError(409, 'over_refund', `Only ${(left / 100).toFixed(2)} can still be refunded on this payment.`);
    let stripeRefund = null;
    if (p.method === 'paypal') throw new HttpError(409, 'paypal_refund', 'Refund PayPal payments in your PayPal dashboard.');
    if (p.method === 'giftcard' && p.gift_ref && p.gift_ref.startsWith('ONLINE')) throw new HttpError(409, 'gift_online', 'This gift card part was paid online and the full card number is not stored here. Add the amount back on the card in Gift cards → look up the card → Adjust.');
    const remote=p.method==='card' && p.stripe_pi;
    if (remote && !opts.stripe) throw new HttpError(503,'card_unavailable','Stripe unavailable.');
    const providerKey=prior?.provider_key || 'xrp-refund-'+crypto.randomUUID();
    if (p.method==='giftcard' && !gift) throw new HttpError(503,'gift_unavailable','Gift cards disabled.');
    if (!prior) q('INSERT INTO refund_attempts(request_id,payment_id,amount,reason,actor,started,provider_key) VALUES(?,?,?,?,?,?,?)')
      .run(key,p.id,amount,reason,req.user.id,now(),providerKey);
    const uncertain=()=>new HttpError(409,'refund_pending','Refund unconfirmed. Reload the tab and check the original refund. Do not issue another.');
    if (remote) {
      // Persist the reservation across network errors. Never re-create an old unknown request.
      if (prior && !prior.provider_id && now()-prior.started>12*3600000) throw uncertain();
      let result;
      try {
        result=prior?.provider_id ? await opts.stripe.refunds.retrieve(prior.provider_id) :
          await opts.stripe.refunds.create({payment_intent:p.stripe_pi,amount},
            {idempotencyKey:providerKey});
      } catch { throw uncertain(); }
      if (!result?.id || result.payment_intent!==p.stripe_pi || result.amount!==amount || result.currency!=='usd') throw uncertain();
      const current=q('SELECT * FROM refund_attempts WHERE request_id=?').get(key);
      if (current.state==='done') return res.json({payment:safePay(p),...tabDetail(p.tab_id)});
      if (current.state!=='pending' || (current.provider_id && current.provider_id!==result.id)) throw conflict();
      stripeRefund=result.id;
      q('UPDATE refund_attempts SET provider_id=? WHERE request_id=?').run(result.id,key);
      if (['failed','canceled'].includes(result.status)) {
        q("UPDATE refund_attempts SET state='failed' WHERE request_id=?").run(key);
        throw new HttpError(409,'refund_failed','Processor declined the refund. Check the tab.');
      }
      if (result.status!=='succeeded') throw uncertain();
    }
    if (p.method==='giftcard' && prior) throw uncertain();
    if (p.method === 'giftcard') {          // the money goes back onto the same card
      if (!gift) throw new HttpError(503, 'gift_unavailable', 'Gift cards are not turned on (GIFTCARDS=on).');
      try { gift.credit(p.gift_ref, amount, { ref: `pos-refund-${p.id}`, by: req.user.name }); }
      catch (e) { throw new HttpError(e.status || 502, 'gift_' + (e.code || 'error'), e.message); }
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!q("UPDATE refund_attempts SET state='done' WHERE request_id=? AND state='pending'").run(key).changes) throw conflict();
      q('INSERT INTO refunds(payment_id,amount_cents,reason,stripe_refund,created_by,approved_by,created_at) VALUES(?,?,?,?,?,?,?)')
        .run(p.id, amount, reason, stripeRefund, req.user.id, approved, now());
      audit(req.user.id,'refund',{payment:p.id,tab:p.tab_id,amount,method:p.method,reason,approved_by:approved});
      db.exec('COMMIT');
    } catch(e) { db.exec('ROLLBACK'); throw e; }
    ticketPaidInPos(p.tab_id);
    const rtab = q('SELECT * FROM tabs WHERE id=?').get(p.tab_id);
    if (loy && rtab && rtab.loyalty_phone && rtab.loyalty_points > 0) {     // take back the points earned on the part of the sale that was refunded
      const tt = tabTotals(rtab.id);
      const claw = Math.min(rtab.loyalty_points, Math.floor(rtab.loyalty_points * amount / Math.max(1, tt.total + tt.tips)));
      if (claw > 0) { loy.credit(rtab.loyalty_phone, -claw, `tab-${rtab.id} refund`, req.user.name, 'clawback'); q('UPDATE tabs SET loyalty_points=loyalty_points-? WHERE id=?').run(claw, rtab.id); }
    }

    res.json({ payment: safePay(p), ...tabDetail(p.tab_id) });
  }));

  /* ── receipts ──────────────────────────────────── */
  function receiptOf(tabId) {
    const d = tabDetail(tabId);
    return {
      venueName: opts.venueName || 'Café',
      tab: { id: d.tab.id, label: d.tab.label, table: d.tab.table_name, orderType: d.tab.order_type, customer: d.tab.customer, createdAt: d.tab.created_at, status: d.tab.status },
      items: d.items.filter(i => i.status === 'active').map(i => ({ name: i.name, qty: i.qty, unit_cents: i.unit_cents, line_cents: i.unit_cents * i.qty, sugar: i.sugar, spice: i.spice, note: i.note, mods: i.mods })),
      adjustments: d.adjustments.map(a => ({ mode: a.mode, value: a.value, reason: a.reason })),
      totals: d.totals,
      payments: d.payments.filter(p => p.status === 'succeeded').map(p => ({ method: p.method, channel: p.channel, gift_last4: p.gift_last4, amount_cents: p.amount_cents, tip_cents: p.tip_cents, tendered_cents: p.tendered_cents, change_cents: p.change_cents, at: p.created_at })),
      refunds: d.refunds.map(r => ({ amount_cents: r.amount_cents, at: r.created_at })),
      loyalty: d.loyalty ? { name: d.loyalty.name, last4: d.loyalty.last4, earned: d.tab.loyalty_points, balance: d.loyalty.points } : null,
    };
  }
  router.get('/tabs/:id/receipt', wrap((req, res) => res.json(receiptOf(Number(req.params.id)))));

  router.post('/tabs/:id/receipt/text', wrap(async (req, res) => {
    if (!opts.sendSms) throw new HttpError(503, 'sms_unavailable', 'Text receipts need Twilio to be set up.');
    const phone = str(req.body && req.body.phone, 30);
    if (phone.replace(/[^0-9]/g, '').length < 10) throw bad('bad_phone', 'Enter a valid phone number.');
    const r = receiptOf(Number(req.params.id));
    const money = c => '$' + (c / 100).toFixed(2);
    const lines = [`${r.venueName} — receipt`, ...r.items.map(i => `${i.qty} x ${i.name}  ${money(i.line_cents)}` + ((i.mods || []).length ? '\n   ' + i.mods.join('\n   ') : ''))];
    if (r.totals.discount) lines.push(`Discount -${money(r.totals.discount)}`);
    lines.push(`Tax ${money(r.totals.tax)}`, `Total ${money(r.totals.total)}`);
    if (r.loyalty && r.loyalty.earned) lines.push(`Rewards: +${r.loyalty.earned} points (balance ${r.loyalty.balance})`);
    const tips = r.totals.tips; if (tips) lines.push(`Tip ${money(tips)}`);
    lines.push('Thank you!');
    try { await opts.sendSms(phone, lines.join('\n')); } catch (e) { throw new HttpError(502, 'sms_error', e.message); }
    audit(req.user.id, 'receipt_text', { tab: Number(req.params.id) });
    res.json({ ok: true });
  }));

  /* ── loyalty (counter) ─────────────────────────── */
  const needLoy = () => { if (!loy) throw new HttpError(503, 'loyalty_unavailable', 'Rewards are not turned on (LOYALTY=on).'); };
  const loyErr = e => (e instanceof HttpError ? e : new HttpError(e.status || 400, e.code || 'loyalty_error', e.message));
  router.post('/loyalty/lookup', wrap((req, res) => { needLoy(); try { res.json({ member: loy.lookup(req.body && req.body.phone) }); } catch (e) { throw loyErr(e); } }));
  router.post('/loyalty/join', wrap((req, res) => {
    needLoy(); const b = req.body || {};
    try { const m = loy.join(b.phone, b.name, str(b.pin, 4)); audit(req.user.id, 'loyalty_join', { last4: m.last4 }); res.status(201).json({ member: m }); } catch (e) { throw loyErr(e); }
  }));
  router.get('/loyalty/members', wrap((req, res) => { needManager(req); needLoy(); res.json({ members: loy.list(200) }); }));
  router.post('/loyalty/member', wrap((req, res) => { needManager(req); needLoy(); try { res.json({ member: loy.detail(req.body && req.body.phone) }); } catch (e) { throw loyErr(e); } }));
  router.post('/loyalty/adjust', wrap((req, res) => {
    needManager(req); needLoy(); const b = req.body || {}; const reason = str(b.reason, 120);
    if (!reason) throw bad('reason_required', 'Enter a reason.');
    try { const m = loy.adjust(b.phone, intIn(b.delta, -100000, 100000, 'delta'), reason, req.user.name); audit(req.user.id, 'loyalty_adjust', { last4: m.last4, delta: b.delta, reason }); res.json({ member: loy.detail(b.phone) }); } catch (e) { throw loyErr(e); }
  }));
  router.post('/loyalty/reset-pin', wrap((req, res) => {
    needManager(req); needLoy();
    try { loy.resetPin(req.body && req.body.phone, str(req.body && req.body.pin, 4)); audit(req.user.id, 'loyalty_reset_pin', { last4: loy.normPhone(req.body.phone).slice(-4) }); res.json({ ok: true }); } catch (e) { throw loyErr(e); }
  }));
  router.post('/tabs/:id/loyalty', wrap((req, res) => {
    needLoy(); const tab = openTab(Number(req.params.id));
    let m; try { m = loy.lookup(req.body && req.body.phone); } catch (e) { throw loyErr(e); }
    q('UPDATE tabs SET loyalty_phone=? WHERE id=?').run(m.phone, tab.id);
    audit(req.user.id, 'loyalty_attach', { tab: tab.id, last4: m.last4 });
    res.json(tabDetail(tab.id));
  }));
  router.delete('/tabs/:id/loyalty', wrap((req, res) => {
    needLoy(); const tab = openTab(Number(req.params.id));
    if (q('SELECT COUNT(*) AS n FROM adjustments WHERE tab_id=? AND removed=0 AND loyalty_points>0').get(tab.id).n > 0) throw new HttpError(409, 'reward_applied', 'A reward is already used on this tab.');
    q('UPDATE tabs SET loyalty_phone=NULL WHERE id=?').run(tab.id);
    res.json(tabDetail(tab.id));
  }));
  // Use reward(s) as a discount. The member's own PIN approves it; without the PIN a manager must approve.
  router.post('/tabs/:id/loyalty/redeem', wrap((req, res) => {
    needLoy(); const tab = openTab(Number(req.params.id)); const b = req.body || {};
    if (!tab.loyalty_phone) throw new HttpError(409, 'no_member', 'Add the rewards member to this tab first.');
    let approvedBy;
    if (str(b.pin, 4)) { try { loy.verify(tab.loyalty_phone, str(b.pin, 4)); } catch (e) { throw loyErr(e); } approvedBy = req.user.id; }
    else approvedBy = approver(req);
    const m = loy.lookup(tab.loyalty_phone), t = tabTotals(tab.id);
    const plan = loy.rewardPlan(intIn(b.rewards, 1, 50, 'rewards'), m.points, t.subtotal - t.discount);
    if (plan.rewards < 1) throw new HttpError(409, 'no_reward', 'Not enough points for a reward, or nothing left to discount.');
    try { loy.spend(tab.loyalty_phone, plan.points, `tab-${tab.id}`, req.user.name); } catch (e) { throw loyErr(e); }
    q("INSERT INTO adjustments(tab_id,mode,value,reason,created_by,approved_by,created_at,loyalty_points) VALUES(?,?,?,?,?,?,?,?)")
      .run(tab.id, 'amount', plan.cents, `Loyalty reward x${plan.rewards}`, req.user.id, approvedBy, now(), plan.points);
    audit(req.user.id, 'loyalty_redeem', { tab: tab.id, rewards: plan.rewards, points: plan.points, cents: plan.cents, member: m.last4 });
    res.status(201).json(tabDetail(tab.id));
  }));

  /* ── gift cards (counter) ──────────────────────── */
  const needGift = () => { if (!gift) throw new HttpError(503, 'gift_unavailable', 'Gift cards are not turned on (GIFTCARDS=on).'); };
  const giftErr = e => (e instanceof HttpError ? e : new HttpError(e.status || 400, 'gift_' + (e.code || 'error'), e.message));
  router.post('/giftcards/balance', wrap((req, res) => {
    needGift();
    if (lockedOut(req.ip)) throw new HttpError(429, 'locked', 'Too many wrong tries. Try again in a few minutes.');
    try { res.json({ card: gift.balance(req.body && req.body.code) }); }
    catch (e) { if (e.code === 'not_found') noteFailure(req.ip); throw giftErr(e); }
  }));
  // Sell a card at the counter. tender: 'cash' goes into the drawer total; 'external' = paid on another card terminal.
  router.post('/giftcards/sell', wrap((req, res) => {
    needGift(); const b = req.body || {};
    const amount = intIn(b.amount_cents, 100, 100000, 'amount_cents');
    const tender = b.tender === 'external' ? 'external' : 'cash';
    let card;
    try { card = gift.issue(amount, { source: 'counter', by: req.user.name }); } catch (e) { throw giftErr(e); }
    q('INSERT INTO gift_sales(ts,last4,amount_cents,tender,user_id) VALUES(?,?,?,?,?)').run(now(), card.last4, amount, tender, req.user.id);
    audit(req.user.id, 'giftcard_sell', { amount, tender, card: card.last4 });
    res.status(201).json({ card });
  }));
  router.get('/giftcards', wrap((req, res) => { needManager(req); needGift(); res.json({ cards: gift.list(200) }); }));
  router.post('/giftcards/lookup', wrap((req, res) => {
    needManager(req); needGift();
    try { res.json({ card: gift.detail(req.body && req.body.code) }); } catch (e) { throw giftErr(e); }
  }));
  router.post('/giftcards/adjust', wrap((req, res) => {
    needManager(req); needGift(); const b = req.body || {};
    const reason = str(b.reason, 120);
    if (!reason) throw bad('reason_required', 'Enter a reason.');
    try {
      const card = gift.adjust(b.code, intIn(b.delta_cents, -100000, 100000, 'delta_cents'), reason, req.user.name);
      audit(req.user.id, 'giftcard_adjust', { card: card.last4, delta: b.delta_cents, reason });
      res.json({ card: gift.detail(b.code) });
    } catch (e) { throw giftErr(e); }
  }));
  router.post('/giftcards/status', wrap((req, res) => {
    needManager(req); needGift(); const b = req.body || {};
    try {
      const card = gift.setStatus(b.code, b.status === 'void' ? 'void' : 'active', req.user.name);
      audit(req.user.id, 'giftcard_' + (b.status === 'void' ? 'void' : 'reactivate'), { card: card.last4 });
      res.json({ card: gift.detail(b.code) });
    } catch (e) { throw giftErr(e); }
  }));

  /* ── inventory (INVENTORY=on) ──────────────────── */
  let stock = null;
  if (opts.inventory && opts.inventory.enabled) {
    stock = setupInventory({ db, router, wrap, needManager, HttpError, bad, str, intIn, audit, MENU_BY_ID, hooks: opts.inventory.hooks });
  }

  /* ── delivery drivers (DELIVERY=on) ────────────── */
  if (opts.delivery && opts.delivery.enabled) {
    drivers = setupDriverRoutes({ db, router, wrap, needManager, str, bad, HttpError, audit, kitchen: opts.kitchen, hashPin, findUserByPin, prepareAccountEdit, revoke });
  }

  /* ── employees (EMPLOYEES=on) ──────────────────── */
  if (opts.employees && opts.employees.enabled) {
    const o = opts.employees, num = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) && n >= lo && n <= hi ? n : d; };
    emp = setupEmployees({ db, router, wrap, needManager, str, bad, HttpError, audit, tz: opts.tz || 'America/New_York', tabTotals,
      cfg: { phoneClock: !!o.phoneClock, overtimeHours: num(o.overtimeHours, 40, 1, 168), otMult: num(o.overtimeMultiplier, 1.5, 1, 4), maxShiftHours: num(o.maxShiftHours, 16, 1, 24) } });
  }

  if (an) an.mountAdmin();

  /* ── invoices (INVOICES=on) ────────────────────── */
  let inv = null;
  if (opts.invoices && opts.invoices.enabled) {
    const o = opts.invoices;
    inv = setupInvoices({ db, router, wrap, needManager, str, intIn, bad, HttpError, audit, taxOf, MENU_BY_ID,
      cfg: { prefix: (o.prefix || 'INV').replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8) || 'INV', termsDays: Math.max(0, Math.min(365, Number(o.termsDays) || 15)),
        business: { name: o.businessName || opts.venueName || 'Café', address: String(o.address || '').replace(/\\n/g, '\n'), phone: o.phone || '', email: o.email || '', taxId: o.taxId || '' },
        paymentInstructions: String(o.paymentInstructions || '').replace(/\\n/g, '\n'), footer: String(o.footer || '').replace(/\\n/g, '\n') } });
  }

  /* ── manager: reports and staff ────────────────── */
  router.get('/audit', wrap((req, res) => {
    needManager(req);
    res.json(require('./audit.cjs')(db, req.query, bad));
  }));

  router.get('/reports/summary', wrap((req, res) => {
    needManager(req, 'reports');
    const from = Number(req.query.from), to = Number(req.query.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) throw bad('bad_range', 'Choose a date range.');
    const tabs = q("SELECT id FROM tabs WHERE status='paid' AND closed_at>=? AND closed_at<?").all(from, to);
    const sum = { tabs: tabs.length, subtotal: 0, discounts: 0, tax: 0, sales: 0 };
    tabs.forEach(t => { const x = tabTotals(t.id); sum.subtotal += x.subtotal; sum.discounts += x.discount; sum.tax += x.tax; sum.sales += x.total; });
    // In-person tenders (POS + kitchen screen) and online payments (kiosk / QR / web) are kept apart: only in-person cash is in the drawer.
    const pay = m => q("SELECT COALESCE(SUM(amount_cents),0) AS a, COALESCE(SUM(tip_cents),0) AS t, COUNT(*) AS n FROM payments WHERE status='succeeded' AND method=? AND channel<>'online' AND created_at>=? AND created_at<?").get(m, from, to);
    const cash = pay('cash'), card = pay('card'), giftPay = pay('giftcard');
    const onl = m => q("SELECT COALESCE(SUM(amount_cents),0) AS a, COALESCE(SUM(tip_cents),0) AS t, COUNT(*) AS n FROM payments WHERE status='succeeded' AND channel='online' AND (? IS NULL OR method=?) AND created_at>=? AND created_at<?").get(m, m, from, to);
    const online = onl(null), onCard = onl('card'), onPaypal = onl('paypal'), onGift = onl('giftcard');
    const onlineTabs = q("SELECT COUNT(*) AS n FROM tabs WHERE status='paid' AND ext_ref LIKE 'online:%' AND closed_at>=? AND closed_at<?").get(from, to).n;
    const kioskTabs = q("SELECT COUNT(*) AS n FROM tabs WHERE status='paid' AND ext_ref LIKE 'kitchen:%' AND closed_at>=? AND closed_at<?").get(from, to).n;
    const giftSold = q("SELECT COUNT(*) AS n, COALESCE(SUM(amount_cents),0) AS a, COALESCE(SUM(CASE WHEN tender='cash' THEN amount_cents ELSE 0 END),0) AS cash_a FROM gift_sales WHERE ts>=? AND ts<?").get(from, to);
    const refunds = q('SELECT COALESCE(SUM(r.amount_cents),0) AS a, COUNT(*) AS n, COALESCE(SUM(CASE WHEN p.method=\'cash\' THEN r.amount_cents ELSE 0 END),0) AS cash_a FROM refunds r JOIN payments p ON p.id=r.payment_id WHERE r.created_at>=? AND r.created_at<?').get(from, to);
    const voids = q("SELECT COUNT(*) AS n FROM tabs WHERE status='void' AND closed_at>=? AND closed_at<?").get(from, to).n;
    const voidedItems = q("SELECT COUNT(*) AS n FROM audit WHERE action='item_void' AND ts>=? AND ts<?").get(from, to).n;
    const lr = q('SELECT COALESCE(SUM(value),0) AS a, COUNT(*) AS n, COALESCE(SUM(loyalty_points),0) AS pts FROM adjustments WHERE loyalty_points>0 AND removed=0 AND created_at>=? AND created_at<?').get(from, to);
    const le = q("SELECT COALESCE(SUM(loyalty_points),0) AS pts FROM tabs WHERE status='paid' AND closed_at>=? AND closed_at<?").get(from, to);
    const invSum = inv ? inv.reportSummary(from, to) : null;
    res.json({
      from, to, ...sum, invoices: invSum,
      loyalty: { redeemedCents: lr.a, redemptions: lr.n, pointsRedeemed: lr.pts, pointsEarned: le.pts },
      cash: { payments: cash.n, amount: cash.a, tips: cash.t, refunded: refunds.cash_a },
      card: { payments: card.n, amount: card.a, tips: card.t },
      giftcard: { payments: giftPay.n, amount: giftPay.a, tips: giftPay.t },
      online: { payments: online.n, amount: online.a, tips: online.t, tabs: onlineTabs, card: onCard.a + onCard.t, paypal: onPaypal.a + onPaypal.t, giftcard: onGift.a + onGift.t },
      kioskCounterTabs: kioskTabs,
      giftSales: { count: giftSold.n, amount: giftSold.a, cash: giftSold.cash_a },
      tips: cash.t + card.t + giftPay.t + online.t, refunds: { count: refunds.n, amount: refunds.a },
      netSales: sum.sales - refunds.a, voidedTabs: voids, voidedItems,
      cashExpectedInDrawer: cash.a + cash.t - refunds.cash_a + giftSold.cash_a + (invSum ? invSum.receivedCash : 0),
    });
  }));


  /* ── manager: sales history by day / month / year, and the transaction list ── */
  const REPORT_TZ = (() => { const z = opts.tz || 'America/New_York'; try { zoneParts(Date.now(), z); return z; } catch (e) { console.error(`[POS] unknown reports time zone "${z}", using America/New_York`); return 'America/New_York'; } })();
  const p2 = n => String(n).padStart(2, '0');
  const ymdOf = ms => { const z = zoneParts(ms, REPORT_TZ); return `${z.year}-${p2(z.month)}-${p2(z.day)}`; };
  const isYmd = v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + 'T00:00:00Z'));
  const addDays = (ymd, n) => { const d = new Date(ymd + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  function historyRange(req) {
    const period = ['day', 'month', 'year'].includes(req.query.period) ? req.query.period : 'day';
    const today = ymdOf(Date.now());
    let to = isYmd(req.query.to) ? req.query.to : today;
    let from = isYmd(req.query.from) ? req.query.from : null;
    if (!from) { const y = Number(to.slice(0, 4)), m = Number(to.slice(5, 7)); from = period === 'day' ? addDays(to, -29) : period === 'month' ? `${m > 11 ? y : y - 1}-${p2(m > 11 ? 1 : m + 1)}-01` : `${y - 4}-01-01`; }
    if (from > to) throw bad('bad_range', 'The start date must be before the end date.');
    if (period === 'day' && Date.parse(to) - Date.parse(from) > 400 * 86400000) throw bad('bad_range', 'Daily view covers at most 400 days. Use months or years for longer.');
    if (Date.parse(to) - Date.parse(from) > 3700 * 86400000) throw bad('bad_range', 'Choose a range of 10 years or less.');
    return { period, from, to, fromMs: localToMs(from, '00:00', REPORT_TZ), toMs: localToMs(addDays(to, 1), '00:00', REPORT_TZ) };
  }
  const bucketOf = (ms, period) => { const k = ymdOf(ms); return period === 'day' ? k : period === 'month' ? k.slice(0, 7) : k.slice(0, 4); };
  router.get('/reports/history', wrap((req, res) => {
    needManager(req, 'reports');
    const { period, from, to, fromMs, toMs } = historyRange(req);
    const rows = new Map(); const blank = key => ({ key, tabs: 0, subtotal: 0, discounts: 0, tax: 0, sales: 0, tips: 0, cash: 0, card: 0, giftcard: 0, online: 0, refunds: 0, refundCount: 0, voids: 0, net: 0, avgTicket: 0 });
    const row = ms => { const k = bucketOf(ms, period); if (!rows.has(k)) rows.set(k, blank(k)); return rows.get(k); };
    q("SELECT id, closed_at FROM tabs WHERE status='paid' AND closed_at>=? AND closed_at<?").all(fromMs, toMs).forEach(t => { const r = row(t.closed_at), x = tabTotals(t.id); r.tabs++; r.subtotal += x.subtotal; r.discounts += x.discount; r.tax += x.tax; r.sales += x.total; });
    q("SELECT method, channel, amount_cents, tip_cents, created_at FROM payments WHERE status='succeeded' AND created_at>=? AND created_at<?").all(fromMs, toMs).forEach(p => { const r = row(p.created_at); r.tips += p.tip_cents; r[p.channel === 'online' ? 'online' : p.method] += p.amount_cents; });
    q('SELECT amount_cents, created_at FROM refunds WHERE created_at>=? AND created_at<?').all(fromMs, toMs).forEach(f => { const r = row(f.created_at); r.refunds += f.amount_cents; r.refundCount++; });
    q("SELECT closed_at FROM tabs WHERE status='void' AND closed_at>=? AND closed_at<?").all(fromMs, toMs).forEach(t => { row(t.closed_at).voids++; });
    const out = [...rows.values()].sort((a, b) => a.key < b.key ? -1 : 1);
    const tot = blank('total'); out.forEach(r => { r.net = r.sales - r.refunds; r.avgTicket = r.tabs ? Math.round(r.sales / r.tabs) : 0; for (const k of Object.keys(tot)) if (k !== 'key' && k !== 'avgTicket') tot[k] += r[k]; });
    tot.avgTicket = tot.tabs ? Math.round(tot.sales / tot.tabs) : 0;
    res.json({ period, from, to, tz: REPORT_TZ, rows: out, totals: tot });
  }));
  const csvCell = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  function transactionList(fromMs, toMs) {
    const pays = q(`SELECT p.id, p.tab_id, p.method, p.channel, p.amount_cents, p.tip_cents, p.status, p.created_at, p.gift_ref, t.ticket_seq, t.label, t.table_name, t.order_type, t.customer,
        (SELECT COALESCE(SUM(r.amount_cents),0) FROM refunds r WHERE r.payment_id=p.id) AS refunded
      FROM payments p JOIN tabs t ON t.id=p.tab_id WHERE p.status='succeeded' AND p.created_at>=? AND p.created_at<? ORDER BY p.created_at, p.id`).all(fromMs, toMs);
    return pays.map(p => ({ id: p.id, tabId: p.tab_id, ticket: p.ticket_seq || '', at: p.created_at, date: ymdOf(p.created_at), time: (z => `${p2(z.hour)}:${p2(z.minute)}`)(zoneParts(p.created_at, REPORT_TZ)),
      method: p.method, channel: p.channel, amount: p.amount_cents, tip: p.tip_cents, refunded: p.refunded, label: p.label || p.table_name || p.customer || '', orderType: p.order_type, giftLast4: p.gift_ref ? String(p.gift_ref).slice(-4) : '' }));
  }
  router.get('/reports/transactions', wrap((req, res) => {
    needManager(req, 'reports');
    const day = isYmd(req.query.date) ? req.query.date : null;
    const r = day ? { from: day, to: day, fromMs: localToMs(day, '00:00', REPORT_TZ), toMs: localToMs(addDays(day, 1), '00:00', REPORT_TZ) } : historyRange(req);
    const list = transactionList(r.fromMs, r.toMs);
    if (req.query.format === 'csv') {
      const m = c => (c / 100).toFixed(2);
      const lines = [['Date', 'Time', 'Payment', 'Tab', 'Ticket', 'Order type', 'Name / table', 'Method', 'Channel', 'Amount', 'Tip', 'Refunded', 'Gift card last 4'].join(',')]
        .concat(list.map(x => [x.date, x.time, x.id, x.tabId, x.ticket, x.orderType, x.label, x.method, x.channel, m(x.amount), m(x.tip), m(x.refunded), x.giftLast4].map(csvCell).join(',')));
      res.set('Content-Type', 'text/csv; charset=utf-8'); res.set('Content-Disposition', `attachment; filename="transactions-${r.from}_${r.to}.csv"`); return res.send('﻿' + lines.join('\r\n') + '\r\n');
    }
    if (list.length > 2000) return res.json({ from: r.from, to: r.to, tz: REPORT_TZ, truncated: true, count: list.length, transactions: list.slice(-2000) });
    res.json({ from: r.from, to: r.to, tz: REPORT_TZ, count: list.length, transactions: list });
  }));

  function prepareAccountEdit(row,b) {
    if (b.active!==undefined && typeof b.active!=='boolean') throw bad('bad_update','Invalid status.');
    if (b.active===true && !row.active && b.pin===undefined)
      throw bad('pin_required','Set a new PIN when reactivating an account.');
    const active=b.active===undefined ? row.active : Number(b.active);
    if (b.pin===undefined) return [active,row.salt,row.pin_hash];
    const pin=str(b.pin,12);
    if (!/^\d{4,8}$/.test(pin)) throw bad('bad_pin_format','A PIN is 4 to 8 digits.');
    if (findUserByPin(pin) || drivers?.driverByPin(pin) || pinMatches(row,pin))
      throw bad('pin_in_use','Choose a different unused PIN.');
    const salt=(row.salt.startsWith('limited-') ? 'limited-' : '') + crypto.randomBytes(16).toString('hex');
    return [active,salt,staffHash(pin,salt)];
  }
  router.get('/users', wrap((req, res) => {
    needManager(req);
    res.json({ users: profiles.list() });
  }));
  router.post('/users', wrap((req, res) => {
    needManager(req); const b = req.body || {};
    const name = str(b.name, 40), role = b.role ?? 'cashier', pin = str(b.pin, 12);
    if (!name) throw bad('name_required', 'Enter a name.');
    if (!/^\d{4,8}$/.test(pin)) throw bad('bad_pin_format', 'A PIN is 4 to 8 digits.');
    if (profiles.owner && role==='manager' && !req.user.owner) throw new HttpError(403,'owner_only','Owner required.');
    const id = createUser(name, role, pin);
    audit(req.user.id, 'user_add', { id, name, role });
    res.status(201).json({ users: profiles.list() });
  }));
  router.patch('/users/:id', wrap((req, res) => {
    needManager(req); const id = Number(req.params.id); const b = req.body || {};
    const u = q('SELECT * FROM users WHERE id=?').get(id);
    if (!u) throw new HttpError(404, 'not_found', 'Staff member not found');
    if (b.role !== undefined || (b.active !== undefined && typeof b.active !== 'boolean'))
      throw bad('bad_update','Use a separate account for a new role.');
    if (profiles.owner && u.role==='manager' && !req.user.owner)
      throw new HttpError(403,'owner_only','Owner required.');
    if (b.active===false && (id===profiles.owner || (u.role==='manager' &&
        !q("SELECT 1 FROM users WHERE role='manager' AND active=1 AND id<>?").get(id))))
      throw new HttpError(409,'last_manager','Keep the owner and at least one manager active.');
    const changes=prepareAccountEdit(u,b);
    q('UPDATE users SET active=?, salt=?, pin_hash=? WHERE id=?').run(...changes,id);
    revoke(id);
    audit(req.user.id, 'user_edit', { id, active: b.active, pin_changed: b.pin !== undefined });
    res.json({ users: profiles.list() });
  }));

  router.use((err, req, res, next) => {   // eslint-disable-line no-unused-vars
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.code, message: err.message });
    console.error('[POS]', err);
    res.status(500).json({ error: 'server_error', message: 'Something went wrong.' });
  });

  /* ══ Kiosk / QR / online orders in the POS ═══════════════════════
     • Pay-at-counter kiosk and QR tickets become OPEN tabs as soon as they reach the kitchen
       (ext_ref kitchen:<ticket id>). Pay them in the POS, or with Cash / Card on the kitchen screen.
     • Orders paid online become CLOSED tabs once the payment is confirmed (ext_ref online:<ref>),
       with channel 'online' payments, so reports show them without touching the cash drawer.
     The server prices everything from the menu itself; money figures written on tickets are not trusted. */
  const extOf = id => 'kitchen:' + String(id).slice(0, 80);
  const liveTabFor = id => q("SELECT * FROM tabs WHERE ext_ref=? AND status<>'void' ORDER BY id DESC LIMIT 1").get(extOf(id));

  /** [{ id|menuId, qty, opts, sugar, spice, name }] → priced lines. Throws HttpError if something is not on the menu. */
  function priceLines(items) {
    if (!Array.isArray(items) || !items.length) throw new HttpError(409, 'no_items', 'This order has no items.');
    return items.map(it => {
      const id = Number(it.menuId !== undefined ? it.menuId : it.id), qty = Number(it.qty);
      if (!Number.isInteger(id) || !MENU_BY_ID[id]) throw new HttpError(409, 'not_priceable', `"${it.name || 'An item'}" is not on the menu any more. Ring this order up in the POS.`);
      if (!Number.isInteger(qty) || qty < 1 || qty > 99) throw new HttpError(409, 'bad_qty', `Bad quantity for ${it.name || 'an item'}.`);
      let line; try { line = lineCents(id, it.opts || undefined); } catch (e) { if (e instanceof MenuError) throw new HttpError(409, 'not_priceable', e.message + ' Ring this order up in the POS.'); throw e; }
      const m = MENU_BY_ID[id];
      return { m, qty, line, sugar: m.sugar && SUGAR_LEVELS.includes(it.sugar) ? it.sugar : null, spice: m.spice && SPICE_LEVELS.includes(it.spice) ? it.spice : null };
    });
  }
  /** Write a tab. Call inside a transaction. x: { ext, label, table, orderType, customer, phone, lines, couponCents(sub)|couponFixed, couponLabel, rewardCents, feeCents(food)|fee, feeTaxable, ticket } */
  function writeTab(x, t) {
    const tabId = Number(q("INSERT INTO tabs(label,table_name,order_type,customer,phone,status,created_at,ext_ref) VALUES(?,?,?,?,?,'open',?,?)")
      .run(str(x.label, 40), str(x.table, 30), ORDER_TYPES.includes(x.orderType) ? x.orderType : 'takeout', str(x.customer, 60), str(x.phone, 30), t, x.ext).lastInsertRowid);
    x.lines.forEach(l => q('INSERT INTO tab_items(tab_id,menu_id,name,unit_cents,qty,sugar,spice,note,person,created_at,mods,opts,ticket,sent_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(tabId, l.m.id, l.m.name.en, l.line.cents, l.qty, l.sugar, l.spice, '', '', t, JSON.stringify(l.line.mods), Object.keys(l.line.opts).length ? JSON.stringify(l.line.opts) : null, str(x.ticket || x.label, 40), t));   // already on the kitchen board
    const sub = tabTotals(tabId).subtotal;
    const coupon = Math.min(sub, Math.max(0, (typeof x.couponCents === 'function' ? x.couponCents(sub) : x.couponFixed) | 0));
    if (coupon > 0) q("INSERT INTO adjustments(tab_id,mode,value,reason,created_at) VALUES(?,'amount',?,?,?)").run(tabId, coupon, str(x.couponLabel || 'Coupon', 120), t);
    const reward = Math.min(sub - coupon, Math.max(0, x.rewardCents | 0));
    if (reward > 0) q("INSERT INTO adjustments(tab_id,mode,value,reason,created_at) VALUES(?,'amount',?,?,?)").run(tabId, reward, 'Rewards (online)', t);
    const fee = Math.max(0, (typeof x.feeCents === 'function' ? x.feeCents(sub - coupon) : x.fee) | 0);
    if (fee > 0) q('UPDATE tabs SET fee_cents=?, fee_taxable=? WHERE id=?').run(fee, x.feeTaxable ? 1 : 0, tabId);
    return { tabId, couponCents: coupon };
  }
  const addPay = (tabId, p, t) => Number(q("INSERT INTO payments(tab_id,method,amount_cents,tip_cents,tendered_cents,change_cents,status,stripe_pi,gift_ref,idem_key,created_at,updated_at,channel) VALUES(?,?,?,?,?,0,'succeeded',?,?,?,?,?,?)")
    .run(tabId, p.method, p.amount, p.tip || 0, p.method === 'cash' ? p.amount + (p.tip || 0) : null, p.stripe_pi || null, p.gift_ref || null, p.key, t, t, p.channel).lastInsertRowid);

  /** A delivery fee for a kiosk ticket, worked out again from the ZIP (the ticket's own figure is not used). */
  const deliveryFeeFn = order => (order.orderType === 'delivery' && opts.delivery && opts.delivery.enabled && order.deliveryZip)
    ? food => { try { return opts.delivery.quote(String(order.deliveryZip), food).feeCents; } catch (e) { return 0; } } : null;

  /** Pay-at-counter kiosk / QR ticket → open tab (once). o: { couponCents(sub), giftCents, giftLast4 } */
  function ticketToTab(order, o = {}) {
    const had = liveTabFor(order.id);
    if (had) return { tabId: had.id, already: true };
    const lines = priceLines(order.items);
    const t = now(), ext = extOf(order.id);
    db.exec('BEGIN');
    try {
      const w = writeTab({ ext, label: order.orderNum, table: order.table, orderType: order.orderType, customer: order.customerName, phone: order.phone, lines,
        couponCents: o.couponCents, couponLabel: 'Coupon ' + (order.couponCode || '') + ' (kiosk)', feeCents: deliveryFeeFn(order), feeTaxable: opts.delivery && opts.delivery.feeTaxable, ticket: order.orderNum }, t);
      const total = tabTotals(w.tabId).total, gift = Math.min(total, Math.max(0, o.giftCents | 0));
      if (gift > 0) addPay(w.tabId, { method: 'giftcard', amount: gift, gift_ref: 'ONLINE' + String(o.giftLast4 || '').slice(-4), key: ext + ':gift:' + w.tabId, channel: 'online' }, t);   // already taken off the card online (checked against its ledger)
      if (tabTotals(w.tabId).due === 0) q("UPDATE tabs SET status='paid', closed_at=? WHERE id=?").run(t, w.tabId);
      audit(null, 'ticket_tab', { tab: w.tabId, order: order.orderNum, gift });
      db.exec('COMMIT');
      return { tabId: w.tabId, already: false };
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  /** Cash / Card on the kitchen screen: pays the ticket's tab (opening it first if needed). */
  function kitchenSale(order, method, o, employeeId) {
    if (!['cash', 'card'].includes(method)) throw bad('bad_method', 'Choose cash or card.');
    const tabId = ticketToTab(order, o).tabId;
    const tab = q('SELECT * FROM tabs WHERE id=?').get(tabId);
    const tt = tabTotals(tabId);
    if (q("SELECT 1 FROM payments WHERE tab_id=? AND status='pending'").get(tabId))
      throw new HttpError(409,'payment_pending','Check the pending payment in POS first.');
    const kp = q("SELECT * FROM payments WHERE tab_id=? AND channel IN ('kitchen','pos') AND method IN ('cash','card') AND status='succeeded' ORDER BY id DESC LIMIT 1").get(tabId);
    if (tab.status === 'paid' || tt.due === 0)               // a second tap, another screen, or already paid in the POS
      return { tabId, method: kp ? kp.method : method, amountCents: kp ? kp.amount_cents : 0, tipCents: kp ? kp.tip_cents : 0, totalCents: tt.total, already: true, inPos: !!(kp && kp.channel === 'pos') };
    const t = now(), tip = Math.max(0, Math.min(o.tipCents | 0, MAX_CENTS)), amount = tt.payable;
    db.exec('BEGIN');
    try {
      addPay(tabId, { method, amount, tip, key: extOf(order.id) + ':' + tabId + ':' + t, channel: 'kitchen' }, t);
      q("UPDATE tabs SET status='paid', closed_at=? WHERE id=?").run(t, tabId);
      audit(employeeId, 'kitchen_collect', { tab: tabId, order: order.orderNum, method, amount, tip });
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { tabId, method, amountCents: amount, tipCents: tip, giftCents: tt.paid, totalCents: tt.total, already: false };
  }
  /** Undo on the kitchen screen: cancels the kitchen-screen payment and puts the tab back to open. */
  function kitchenUndo(orderId, employeeId) {
    const tab = liveTabFor(orderId);
    if (!tab) return { already: true };
    const kpays = q("SELECT * FROM payments WHERE tab_id=? AND channel='kitchen' AND status='succeeded'").all(tab.id);
    if (!kpays.length) {
      if (tab.status === 'paid') throw new HttpError(409, 'paid_in_pos', 'This order was paid in the POS. Refund it there.');
      return { tabId: tab.id, already: true };
    }
    if (kpays.some(p=>pendingRefund(p.id))) throw conflict();
    if (q('SELECT COUNT(*) AS n FROM refunds WHERE payment_id IN (' + kpays.map(p => p.id).join(',') + ')').get().n) throw new HttpError(409, 'has_refunds', 'This payment already has a refund in the POS. Handle it there.');
    const t = now();
    db.exec('BEGIN');
    try {
      q("UPDATE payments SET status='canceled', updated_at=? WHERE tab_id=? AND channel='kitchen' AND status='succeeded'").run(t, tab.id);
      q("UPDATE tabs SET status='open', closed_at=NULL WHERE id=?").run(tab.id);
      audit(employeeId, 'kitchen_uncollect', { tab: tab.id, order: tab.label });
      db.exec('COMMIT');
    } catch (e) { db.exec('ROLLBACK'); throw e; }
    return { tabId: tab.id, already: false };
  }
  /** Ticket cancelled on the kitchen screen: an unpaid open tab is voided (a paid one is left for a refund in the POS). */
  function ticketCancelled(orderId) {
    const tab = liveTabFor(orderId);
    if (!tab || tab.status !== 'open') return false;
    if (q("SELECT COUNT(*) AS n FROM payments WHERE tab_id=? AND status IN ('succeeded','pending') AND channel<>'online'").get(tab.id).n) return false;
    const t = now();
    q("UPDATE payments SET status='canceled', updated_at=? WHERE tab_id=? AND status='succeeded'").run(t, tab.id);   // the online gift card part (see the cancel warning on the kitchen screen)
    q("UPDATE tabs SET status='void', closed_at=?, void_reason=? WHERE id=?").run(t, 'Order cancelled on the kitchen screen', tab.id);
    audit(null, 'ticket_cancel_tab', { tab: tab.id, order: tab.label });
    return true;
  }
  /** A kitchen-linked tab was paid in the POS: mark its ticket paid on every kitchen screen. */
  function ticketPaidInPos(tabId, verify=false) {
    try {
      const tab = q('SELECT * FROM tabs WHERE id=?').get(tabId);
      if (!tab || !tab.ext_ref || !tab.ext_ref.startsWith('kitchen:') || !opts.kitchen || !opts.kitchen.list) return;
      const id = tab.ext_ref.slice(8), ticket = opts.kitchen.list().find(o => o.id === id);
      if (!ticket) {
        if (verify) throw new HttpError(409,'missing_ticket','Kitchen ticket unavailable. Verify manually.');
        return;
      }
      const publish = item => {
        if (!opts.kitchen.upsert([item]) && verify) throw new HttpError(503,'sync_failed','Check kitchen status.');
      };
      const refunded=q('SELECT COALESCE(SUM(r.amount_cents),0) AS n FROM refunds r JOIN payments p ON p.id=r.payment_id WHERE p.tab_id=?').get(tabId).n;
      const gross=q("SELECT COALESCE(SUM(amount_cents+tip_cents),0) AS n FROM payments WHERE tab_id=? AND status='succeeded'").get(tabId).n;
      const refundState=refunded ? (refunded>=gross ? 'full' : 'partial') : null;
      if (ticket.collected?.tabId===tabId && ticket.paid) {
        if ((ticket.refundState||null)!==refundState) publish({...ticket,refundState});
        return;
      }
      const p = q("SELECT * FROM payments WHERE tab_id=? AND status='succeeded' AND channel<>'online' ORDER BY id DESC LIMIT 1").get(tabId);
      const pay = q("SELECT COALESCE(SUM(amount_cents),0) AS a, COALESCE(SUM(tip_cents),0) AS t FROM payments WHERE tab_id=? AND status='succeeded' AND channel<>'online'").get(tabId);
      publish({ ...ticket, paid: true, refundState, collected: { method: p ? p.method : 'cash', at: now(), tabId, amount: (pay.a / 100).toFixed(2), tip: (pay.t / 100).toFixed(2), inPos: p?.channel!=='kitchen' } });
    } catch (e) { if (verify) throw e; console.error('[POS] could not update the kitchen ticket:', e.message); }
  }

  /* ── online payments ──
     rec (saved when the payment starts): { items:[{id,qty,opts}], orderNum, customer, orderType, couponCode, couponCents, rewardCents,
       feeCents, feeTaxable, tipCents, giftCents, giftCode, totalCents, method:'card'|'paypal' } */
  function savePending(ref, rec) {
    q('INSERT OR REPLACE INTO pending_online(ref,data,created_at) VALUES(?,?,?)').run(String(ref).slice(0, 120), JSON.stringify(rec), now());
  }
  const pendingOf = ref => { const r = q('SELECT * FROM pending_online WHERE ref=?').get(ref); return r ? { ...r, rec: JSON.parse(r.data) } : null; };
  const dropPending = ref => q('DELETE FROM pending_online WHERE ref=?').run(ref);
  const listPending = (olderThanMs) => q('SELECT ref, created_at FROM pending_online WHERE created_at<? ORDER BY created_at LIMIT 50').all(now() - olderThanMs);
  /** Record a confirmed online order as a closed tab (once). pay: { stripe_pi?, paypalCapture? } */
  function recordOnline(ref, pay = {}, recIn) {
    const ext = 'online:' + String(ref).slice(0, 110);
    const had = q("SELECT id FROM tabs WHERE ext_ref=? AND status<>'void'").get(ext);
    if (had) { dropPending(ref); return { tabId: had.id, already: true }; }
    const pend = recIn ? { rec: recIn } : pendingOf(ref);
    if (!pend) return null;
    const r = pend.rec, t = now();
    let lines;
    try { lines = priceLines(r.items); } catch (e) { console.error(`[POS] online order ${r.orderNum} could not be recorded: ${e.message}`); dropPending(ref); return null; }
    db.exec('BEGIN');
    try {
      const w = writeTab({ ext, label: r.orderNum, orderType: r.orderType, customer: r.customer, phone: r.phone, lines, couponFixed: r.couponCents, couponLabel: 'Coupon ' + (r.couponCode || '') + ' (online)',
        rewardCents: r.rewardCents, fee: r.feeCents, feeTaxable: r.feeTaxable, ticket: r.orderNum }, t);
      const total = tabTotals(w.tabId).total;
      const gift = Math.min(total, Math.max(0, r.giftCents | 0));
      if (gift > 0) addPay(w.tabId, { method: 'giftcard', amount: gift, gift_ref: r.giftCode || null, key: ext + ':gift', channel: 'online' }, t);
      const rest = total - gift, tip = Math.max(0, r.tipCents | 0);
      if (rest > 0 || tip > 0) addPay(w.tabId, { method: r.method === 'paypal' ? 'paypal' : r.method === 'giftcard' ? 'giftcard' : 'card', amount: rest, tip, stripe_pi: pay.stripe_pi || null,
        gift_ref: r.method === 'giftcard' ? r.giftCode : null, key: ext + ':pay', channel: 'online' }, t);
      q("UPDATE tabs SET status='paid', closed_at=? WHERE id=?").run(t, w.tabId);
      if (Number.isInteger(r.totalCents) && r.totalCents !== total + tip) console.warn(`[POS] online order ${r.orderNum}: charged ${r.totalCents}, POS tab ${total + tip} (menu changed in between?)`);
      audit(null, 'online_order', { tab: w.tabId, order: r.orderNum, method: r.method, total, tip, gift, paypal: pay.paypalCapture || undefined });
      dropPending(ref);
      db.exec('COMMIT');
      return { tabId: w.tabId, already: false };
    } catch (e) { db.exec('ROLLBACK'); throw e; }
  }

  app.use('/pos', router);
  console.log(process.env.XRP_MODE === 'staging' ? 'POS enabled.' : `POS enabled (database: ${dbFile}).`);
  return { enabled: true, db, authenticate, kitchenSale, kitchenUndo, ticketToTab, ticketCancelled, savePending, recordOnline, dropPending, listPending, HttpError };
}

module.exports = { mountPos };
