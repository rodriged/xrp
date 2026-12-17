/* ══════════════════════════════════════════════════════
   Ideal Café — in-house delivery (off unless DELIVERY=on)
   ──────────────────────────────────────────────────────
   • Fees and zones are by ZIP code. A "zone" is a ZIP code the café delivers to, with its own
     fee and (optional) minimum order. There is no map or distance lookup: the server cannot
     check that a street address is real, only that the ZIP is one you serve.
   • With no zones listed, delivery is flat: one fee (DELIVERY_FEE_CENTS) for every address.
   • The fee is worked out here, on the server, from what the guest orders; the page's number
     must match or the payment is refused (same rule as the rest of the total).
   • Basis for the minimum and the free-delivery threshold: the food after the coupon.
   ══════════════════════════════════════════════════════ */

class DeliveryError extends Error {
  constructor(code, message, status = 400) { super(message); this.code = code; this.status = status; }
}

function normZip(raw) {
  const m = String(raw == null ? '' : raw).trim().match(/^(\d{5})(?:[-\s]?\d{4})?$/);
  return m ? m[1] : '';
}

function createDelivery(env = {}) {
  const enabled = /^(on|true|1|yes)$/i.test(env.DELIVERY || '');
  const cents = (v, def) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n) : def; };
  const zones = new Map();
  String(env.DELIVERY_ZONES || '').split(',').map(s => s.trim()).filter(Boolean).forEach(entry => {
    const [z, fee, min] = entry.split(':').map(s => s.trim());
    const zip = normZip(z);
    if (zip) zones.set(zip, { zip, feeCents: cents(fee, cents(env.DELIVERY_FEE_CENTS, 0)), minCents: cents(min, cents(env.DELIVERY_MIN_CENTS, 0)) });
  });
  const flatFeeCents = cents(env.DELIVERY_FEE_CENTS, 0);
  const minCents = cents(env.DELIVERY_MIN_CENTS, 0);
  const freeOverCents = cents(env.DELIVERY_FREE_OVER_CENTS, 0);
  const feeTaxable = /^(on|true|1|yes)$/i.test(env.DELIVERY_FEE_TAXABLE || '');
  const etaMin = Math.max(10, Math.min(180, cents(env.DELIVERY_ETA_MIN, 45)));
  const zipRequired = zones.size > 0;

  /** Fee for an order whose food (after coupon) is `foodCents`. Throws DeliveryError when it cannot be delivered. */
  function quote(zipRaw, foodCents) {
    let zone = null, zip = '';
    if (zipRequired) {
      zip = normZip(zipRaw);
      if (!zip) throw new DeliveryError('delivery_zip_required', 'Enter the delivery ZIP code.');
      zone = zones.get(zip);
      if (!zone) throw new DeliveryError('delivery_out_of_zone', 'Sorry, we do not deliver to that ZIP code.');
    }
    const min = zone ? zone.minCents : minCents;
    if (foodCents < min) throw new DeliveryError('delivery_min_not_met', `Delivery to this address needs an order of at least $${(min / 100).toFixed(2)}.`, 409);
    const base = zone ? zone.feeCents : flatFeeCents;
    const feeCents = freeOverCents > 0 && foodCents >= freeOverCents ? 0 : base;
    return { feeCents, zip, minCents: min };
  }

  return {
    enabled, zones, quote, feeTaxable, etaMin, zipRequired, DeliveryError,
    publicConfig() {
      return { enabled, zipRequired, zones: [...zones.values()], flatFeeCents, minCents, freeOverCents, feeTaxable, etaMin };
    },
  };
}

/* ── driver screen support (mounted by pos.js; drivers sign in with their own PIN) ───────── */
const ORDERS_KEY = 'soreal_kitchen_orders';

function setupDriverRoutes({ db, router, wrap, needManager, str, bad, HttpError, audit, kitchen, hashPin, findUserByPin, sessions }) {
  const q = sql => db.prepare(sql);
  db.exec(`CREATE TABLE IF NOT EXISTS drivers(
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, salt TEXT NOT NULL, pin_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1)`);
  const crypto = require('crypto');
  const first = name => String(name || '').trim().split(/\s+/)[0].slice(0, 20);
  const pinMatch = (row, pin) => { const a = Buffer.from(hashPin(pin, row.salt), 'hex'), b = Buffer.from(row.pin_hash, 'hex'); return a.length === b.length && crypto.timingSafeEqual(a, b); };
  const driverByPin = pin => q('SELECT * FROM drivers WHERE active=1').all().find(d => pinMatch(d, pin)) || null;
  const pinTaken = pin => !!findUserByPin(pin) || !!driverByPin(pin);
  const list = () => q('SELECT id,name,active FROM drivers ORDER BY id').all();
  const needDriver = req => { if (req.user.role !== 'driver' && req.user.role !== 'manager') throw new HttpError(403, 'driver_only', 'Drivers and managers only.'); };
  const needKitchen = () => { if (!kitchen || !kitchen.list) throw new HttpError(503, 'delivery_needs_sync', 'Driver orders need Live Sync (SYNC_VENUES) to be set up.'); };
  const mine = (req, o) => o.driverId === String(req.user.id);

  const view = o => ({
    id: o.id, orderNum: o.orderNum, customerName: o.customerName || '', phone: o.phone || '', address: o.deliveryAddress || '', zip: o.deliveryZip || '', notes: o.notes || '',
    itemCount: Array.isArray(o.items) ? o.items.reduce((n, i) => n + (Number(i.qty) || 0), 0) : 0, items: Array.isArray(o.items) ? o.items.map(i => ({ name: i.name, qty: i.qty })) : [],
    total: o.total, paid: o.paid !== false, payment: o.payment || '', status: o.status, dlv: o.dlv || '', driver: o.driver || '', driverId: o.driverId || '', placedAt: o.placedAt, readyByEstimate: o.readyByEstimate || null, outAt: o.outAt || null,
  });
  const orderOf = id => { needKitchen(); const o = kitchen.list().find(x => x.id === id && x.orderType === 'delivery'); if (!o) throw new HttpError(404, 'order_not_found', 'Delivery order not found.'); return o; };

  router.get('/delivery/orders', wrap((req, res) => {
    needDriver(req); needKitchen();
    const all = kitchen.list().filter(o => o.orderType === 'delivery' && o.status !== 'cancelled' && o.dlv !== 'delivered' && o.status !== 'done');
    res.json({ orders: all.map(view).sort((a, b) => a.placedAt - b.placedAt), me: { id: String(req.user.id), name: req.user.name } });
  }));
  router.post('/delivery/orders/:id/pickup', wrap((req, res) => {
    needDriver(req); const o = orderOf(req.params.id);
    if (o.dlv === 'out') throw new HttpError(409, 'already_out', o.driverId === String(req.user.id) ? 'You already have this one.' : 'Another driver has this order.');
    if (o.status !== 'ready') throw new HttpError(409, 'not_ready', 'The kitchen has not marked this order ready yet.');
    kitchen.upsert([{ ...o, dlv: 'out', driver: first(req.user.name), driverId: String(req.user.id), outAt: Date.now() }]);
    audit(null, 'delivery_pickup', { order: o.orderNum, driver: req.user.name });
    res.json({ ok: true });
  }));
  router.post('/delivery/orders/:id/delivered', wrap((req, res) => {
    needDriver(req); const o = orderOf(req.params.id);
    if (o.dlv !== 'out') throw new HttpError(409, 'not_out', 'Pick the order up first.');
    if (!mine(req, o) && req.user.role !== 'manager') throw new HttpError(403, 'not_yours', 'That order is with another driver.');
    const t = Date.now();
    kitchen.upsert([{ ...o, dlv: 'delivered', status: 'done', deliveredAt: t, resolvedAt: t }]);
    audit(null, 'delivery_delivered', { order: o.orderNum, driver: o.driver });
    res.json({ ok: true });
  }));
  router.post('/delivery/orders/:id/release', wrap((req, res) => {
    needDriver(req); const o = orderOf(req.params.id);
    if (o.dlv !== 'out') throw new HttpError(409, 'not_out', 'That order is not out for delivery.');
    if (!mine(req, o) && req.user.role !== 'manager') throw new HttpError(403, 'not_yours', 'That order is with another driver.');
    const { dlv, driver, driverId, outAt, ...rest } = o;       // eslint-disable-line no-unused-vars
    kitchen.upsert([rest]);
    audit(null, 'delivery_release', { order: o.orderNum, driver: o.driver });
    res.json({ ok: true });
  }));

  router.get('/drivers', wrap((req, res) => { needManager(req); res.json({ drivers: list() }); }));
  router.post('/drivers', wrap((req, res) => {
    needManager(req); const b = req.body || {}; const name = str(b.name, 40), pin = str(b.pin, 12);
    if (!name) throw bad('name_required', 'Enter a name.');
    if (!/^\d{4,8}$/.test(pin)) throw bad('bad_pin_format', 'A PIN is 4 to 8 digits.');
    if (pinTaken(pin)) throw bad('pin_in_use', 'That PIN is already used by someone else.');
    const salt = crypto.randomBytes(16).toString('hex');
    q('INSERT INTO drivers(name,salt,pin_hash) VALUES(?,?,?)').run(name, salt, hashPin(pin, salt));
    audit(req.user.id, 'driver_add', { name });
    res.status(201).json({ drivers: list() });
  }));
  router.patch('/drivers/:id', wrap((req, res) => {
    needManager(req); const id = Number(req.params.id), b = req.body || {};
    const d = q('SELECT * FROM drivers WHERE id=?').get(id); if (!d) throw new HttpError(404, 'not_found', 'Driver not found');
    if (b.active === false) { q('UPDATE drivers SET active=0 WHERE id=?').run(id); for (const [tok, se] of sessions) if (se.userId === 'd' + id) sessions.delete(tok); }
    else if (b.active === true) q('UPDATE drivers SET active=1 WHERE id=?').run(id);
    if (b.pin !== undefined) {
      const pin = str(b.pin, 12);
      if (!/^\d{4,8}$/.test(pin)) throw bad('bad_pin_format', 'A PIN is 4 to 8 digits.');
      const clash = driverByPin(pin); if ((clash && clash.id !== id) || findUserByPin(pin)) throw bad('pin_in_use', 'That PIN is already used by someone else.');
      const salt = crypto.randomBytes(16).toString('hex'); q('UPDATE drivers SET salt=?, pin_hash=? WHERE id=?').run(salt, hashPin(pin, salt), id);
    }
    audit(req.user.id, 'driver_edit', { id, active: b.active, pin_changed: b.pin !== undefined });
    res.json({ drivers: list() });
  }));

  return { driverByPin, pinTaken };
}

module.exports = { createDelivery, DeliveryError, normZip, setupDriverRoutes };
