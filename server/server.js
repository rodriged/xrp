/* ══════════════════════════════════════════════════════
   Ideal Café & Creamery — Payment Backend
   ──────────────────────────────────────────────────────
   Implements the two payment flows kiosk.html expects:

     Stripe:  POST /create-payment-intent
     PayPal:  POST /create-paypal-order
              POST /capture-paypal-order

   Both providers require a small server like this one —
   neither can be completed safely from the browser alone,
   since that would mean trusting a price the guest's own
   browser sent you.

   SETUP
   ─────
   1. npm install
   2. Copy .env.example to .env and fill in your real keys
   3. npm start        (defaults to http://localhost:3001,
                         matching the SERVER constant in
                         kiosk.html)
   ══════════════════════════════════════════════════════ */

// Resolve the deployment mode before opening stores or loading provider clients.
const stage = require('./startup.cjs').initialize(process.env);
const venueLock = stage && require('./recovery.cjs').acquire(process.env.DATA_DIR);
const express = require('express');
const cors = require('cors');
const Stripe = require('stripe');
const twilio = require('twilio');
const path = require('path');
const { mountSync } = require('./sync');
const { mountPos } = require('./pos');
const { createGiftCards } = require('./giftcards');
const { createLoyalty } = require('./loyalty');
const { createDelivery } = require('./delivery');
const { mountReservations } = require('./reservations');
const { mountPromos } = require('./promos');
const { mountCommunity } = require('./community');
const crypto = require('crypto');

const app = express();
const httpSecurity = require('./http-security.cjs');
httpSecurity.mount(app,stage);
if (stage?.persistent || process.env.XRP_FREE_PREVIEW === '1') require('./preview.cjs').protect(app, express, stage);
// Behind a reverse proxy (nginx/Caddy), set TRUST_PROXY=1 so each guest's real IP is used for rate limits.
if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY) || process.env.TRUST_PROXY);
if (!stage) app.use(cors());
if (stage) httpSecurity.parse(app,express);
else app.use(express.json());

const PORT = process.env.PORT || 3001;
const TAX_RATE = 0.0875; // keep in sync with TAX_RATE in kiosk.html

const stripe = process.env.STRIPE_SECRET_KEY ? Stripe(process.env.STRIPE_SECRET_KEY) : null;

const twilioClient = (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN)
  ? twilio(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
  : null;

/* ──────────────────────────────────────────────────────
   MENU PRICES — the server's own source of truth
   ──────────────────────────────────────────────────────
   The browser is never trusted to say what something costs.
   Both payment flows below recompute the total from this
   table using only the item ids and quantities the browser
   sends, so a tampered client can't under-pay.

   IMPORTANT: keep this in sync with MENU_ITEMS in
   kiosk.html whenever you edit the menu or prices. For
   a larger deployment, consider moving this into a shared
   menu.json that both the frontend and this server read
   from, so there's only one place to update.
   ────────────────────────────────────────────────────── */
/* DATA_DIR: where this venue's data files go (default ./data). Run each venue with its own
   .env and its own DATA_DIR so menus, orders, POS, gift cards and loyalty never mix.
   A *_DATA_FILE / POS_DB_FILE setting still wins for that one file. */
const DATA_DIR = path.resolve(__dirname, process.env.DATA_DIR || 'data');
const dataPath = (envName, file) => process.env[envName] || path.join(DATA_DIR, file);

const menu = require('./menu');                 // live menu (editable from the kitchen screen); see menu.js
const { MENU_PRICES } = menu;                   // kept up to date in place whenever the menu changes
const menuInfo = menu.init(dataPath('MENU_DATA_FILE', 'menu.json'), process.env.VENUE || 'ideal', process.env.VENUE_FILE || undefined);
const VENUE_NAME = process.env.POS_VENUE_NAME || menu.VENUE.name;   // receipts, SMS, payment sheet

/* ── Coupon codes ────────────────────────────────────────
   Set COUPONS in .env, comma-separated:  CODE:type:value[:minimumSubtotal]
     WELCOME10:percent:10        10% off the food and drinks
     FIVEOFF:amount:5:20         $5 off orders of $20 or more
   Codes are not case-sensitive. A coupon comes off the subtotal BEFORE tax.
   (No expiry dates or one-use limits yet.)                                   */
function parseCoupons(spec) {
  const out = {};
  (spec || '').split(',').map(x => x.trim()).filter(Boolean).forEach(entry => {
    const [code, type, value, min] = entry.split(':').map(x => x.trim());
    const v = Number(value), m = min ? Number(min) : 0;
    if (!/^[A-Za-z0-9_-]{2,30}$/.test(code || '') || !(v > 0) || !Number.isFinite(m) || m < 0) { console.warn(`[Coupons] ignored bad entry: ${entry}`); return; }
    if (type === 'percent' && v <= 100 && Number.isInteger(v)) out[code.toUpperCase()] = { code: code.toUpperCase(), type, value: v, minCents: Math.round(m * 100) };
    else if (type === 'amount') out[code.toUpperCase()] = { code: code.toUpperCase(), type, value: Math.round(v * 100), minCents: Math.round(m * 100) };
    else console.warn(`[Coupons] ignored bad entry: ${entry}`);
  });
  return out;
}
const COUPONS = parseCoupons(process.env.COUPONS);
const findCoupon = code => (typeof code === 'string' && Object.prototype.hasOwnProperty.call(COUPONS, code.trim().toUpperCase())) ? COUPONS[code.trim().toUpperCase()] : null;

// Whole-cent discount. kiosk.html uses the same formula.
function couponDiscountCents(coupon, subtotalCents) {
  if (!coupon || subtotalCents < coupon.minCents) return 0;
  if (coupon.type === 'percent') return Math.floor((subtotalCents * coupon.value + 50) / 100);
  return Math.min(coupon.value, subtotalCents);
}

class OrderError extends Error { constructor(msg, status = 400, code) { super(msg); this.status = status; if (code) this.code = code; } }

const delivery = createDelivery(process.env);
/* Inventory (INVENTORY=on, needs the POS). pos.js fills in `impl` once it has set up its tables. */
const invOn = /^(on|true|1|yes)$/i.test(process.env.INVENTORY || '');
const invHooks = { impl: null };
const posHooks = { onTicket: null };   // filled in once the POS is set up
/** Refuse an online order that includes something sold out. */
function stockCheck(items) {
  if (!invHooks.impl) return;
  const short = invHooks.impl.shortages(items);
  if (short.length) throw new OrderError('Sorry, ' + short.map(x => (x.left ? `only ${x.left} ${x.name} left` : `${x.name} is sold out`)).join('; ') + '. Please update your order.', 409, 'sold_out');
}
/** For a request that says it is a delivery order: a function that gives the fee once the food total is known. */
function deliveryFn(d) {
  if (!delivery.enabled || !d || typeof d !== 'object') return undefined;
  return food => { try { return delivery.quote(d.zip, food).feeCents; } catch (e) { if (e instanceof delivery.DeliveryError) throw new OrderError(e.message, e.status, e.code); throw e; } };
}

const MAX_TIP_CENTS = 50000; // $500 safety cap
/** Items as the POS records them: [{ id, qty, opts }] (already checked by computeServerTotal). */
const posItems = items => (Array.isArray(items) ? items : []).map(i => ({ id: i.id, qty: i.qty, ...(i.opts && typeof i.opts === 'object' ? { opts: i.opts } : {}) }));
/** Save an online payment that has started, so the POS can record the order once the money is confirmed. */
function posPending(ref, req, t, extra) {
  if (!pos || !pos.enabled) return;
  try {
    const b = req.body || {};
    pos.savePending(ref, { items: posItems(b.items), orderNum: String(b.orderNum || '').slice(0, 30), customer: String(b.customerName || '').slice(0, 60),
      orderType: b.delivery ? 'delivery' : (['dine-in', 'takeout', 'delivery'].includes(b.orderType) ? b.orderType : 'takeout'),
      couponCode: t.coupon || '', couponCents: Math.round(t.discount * 100), rewardCents: Math.round(t.reward * 100), feeCents: t.deliveryCents || 0,
      feeTaxable: !!delivery.feeTaxable, tipCents: Math.round(t.tip * 100), totalCents: t.totalCents, ...extra });
  } catch (e) { console.error('[POS] could not save the online order:', e.message); }
}
function posRecord(ref, pay, rec) {
  if (!pos || !pos.enabled) return null;
  try { return pos.recordOnline(ref, pay, rec); } catch (e) { console.error('[POS] could not record the online order', ref, e.message); return null; }
}

function computeServerTotal(items, opts = {}) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new OrderError('No items in order');
  }
  // Work entirely in integer cents until the very end — floating point
  // arithmetic on dollar amounts (e.g. 22 * 0.0875) can be off by a cent
  // due to binary floating-point representation, which is exactly the
  // kind of subtle bug you don't want in payment code.
  const subtotalCents = items.reduce((sum, { id, qty, opts }) => {
    if (MENU_PRICES[id] === undefined) throw new OrderError(`Unknown menu item id: ${id}`);
    if (!Number.isInteger(qty) || qty <= 0 || qty > 99) throw new OrderError(`Invalid quantity for item id: ${id}`);
    let line;
    try { line = menu.lineCents(id, opts); }                    // base price + chosen options (checked against the menu)
    catch (e) { if (e instanceof menu.MenuError) throw new OrderError(e.message, 400, 'bad_options'); throw e; }
    return sum + line.cents * qty;
  }, 0);
  stockCheck(items);

  let coupon = null, discountCents = 0;
  if (opts.coupon) {
    coupon = findCoupon(opts.coupon);
    if (!coupon) throw new OrderError('That coupon code is not valid.');
    if (subtotalCents < coupon.minCents) throw new OrderError(`This coupon needs an order of at least $${(coupon.minCents / 100).toFixed(2)}.`);
    discountCents = couponDiscountCents(coupon, subtotalCents);
  }

  const tipCents = opts.tipCents === undefined || opts.tipCents === null ? 0 : opts.tipCents;
  if (!Number.isInteger(tipCents) || tipCents < 0 || tipCents > MAX_TIP_CENTS) throw new OrderError('Invalid tip amount');

  // Tax is charged on what the guest actually pays for the food (after the coupon); the tip is not taxed.
  // Exact integer rounding (half-cent rounds up). kiosk.html uses the same formula,
  // so what a guest sees is what is charged. (Math.round(cents * 0.0875) is off by a cent at some half-cent boundaries.)
  // Loyalty reward: the caller works out (and has already checked the PIN for) the discount from what is left to pay for food.
  let rewardCents = 0;
  if (typeof opts.reward === 'function') rewardCents = Math.max(0, Math.min(opts.reward(subtotalCents - discountCents), subtotalCents - discountCents));
  const taxableCents = subtotalCents - discountCents - rewardCents;
  const deliveryCents = typeof opts.delivery === 'function' ? opts.delivery(subtotalCents - discountCents) : 0;     // fee for delivery orders (see delivery.js)
  const taxCents = Math.floor(((taxableCents + (delivery.feeTaxable ? deliveryCents : 0)) * Math.round(TAX_RATE * 10000) + 5000) / 10000);
  const totalCents = taxableCents + taxCents + deliveryCents + tipCents;

  // If the page tells us the total it showed, refuse to charge a different amount.
  if (opts.expectedCents !== undefined && opts.expectedCents !== null && opts.expectedCents !== totalCents) {
    throw new OrderError('The total changed. Please review your order and try again.', 409);
  }
  return {
    subtotal: subtotalCents / 100,
    discount: discountCents / 100,
    reward: rewardCents / 100,
    deliveryCents,
    taxableCents,
    tax: taxCents / 100,
    tip: tipCents / 100,
    total: totalCents / 100,
    totalCents,
    coupon: coupon ? coupon.code : '',
  };
}

const errStatus = err => (err && err.status) || 500;

/* ══════════════════════════════════════════
   LOYALTY — off unless LOYALTY=on. See loyalty.js.
   ══════════════════════════════════════════ */
const loyalty = createLoyalty(
  dataPath('LOYALTY_DATA_FILE', 'loyalty.json'),
  { enabled: /^(on|true|1|yes)$/i.test(process.env.LOYALTY || ''),
    pointsPerDollar: Number(process.env.LOYALTY_POINTS_PER_DOLLAR) || 1,
    rewardPoints: Number(process.env.LOYALTY_REWARD_POINTS) || 100,
    rewardCents: Number(process.env.LOYALTY_REWARD_CENTS) || 500,
    holdMs: Number(process.env.GIFTCARD_HOLD_MS) || undefined });
const MIN_FOOD_AFTER_REWARD = 100;    // a reward never takes an order below $1.00 of food, so the card still has something to charge

/** Check the guest's phone + PIN and set up the reward discount for computeServerTotal. Returns null when no one is signed in. */
function loyaltyCtx(l) {
  if (!l || !l.phone) return null;
  if (!loyalty.enabled) throw Object.assign(new OrderError('Rewards are not turned on.', 400), { code: 'loyalty_off' });
  const member = loyalty.verify(l.phone, l.pin);        // throws a LoyaltyError (wrong PIN, locked, no account)
  const ctx = { phone: member.phone, member, requested: Number.isInteger(l.rewards) ? l.rewards : 0, rewards: 0, points: 0 };
  ctx.reward = remaining => {
    const p = loyalty.rewardPlan(ctx.requested, member.points, remaining - MIN_FOOD_AFTER_REWARD);
    ctx.rewards = p.rewards; ctx.points = p.points; return p.cents;
  };
  return ctx;
}
const loyaltyHits = new Map();
function loyaltyLimited(req, res) {
  const t = Date.now(), rec = loyaltyHits.get(req.ip) || { start: t, n: 0 };
  if (t - rec.start > 60000) { rec.start = t; rec.n = 0; }
  rec.n++; loyaltyHits.set(req.ip, rec);
  if (rec.n > (Number(process.env.LOYALTY_RATE_PER_MIN) || 15)) { res.status(429).json({ error: 'Too many tries. Please wait a minute.', code: 'rate' }); return true; }
  return false;
}
setInterval(() => { const c = Date.now() - 120000; loyaltyHits.forEach((r, ip) => { if (r.start < c) loyaltyHits.delete(ip); }); }, 60000).unref();
const loyaltyOn = (req, res, next) => loyalty.enabled ? next() : res.status(404).json({ error: 'Rewards are not turned on.' });
const loyaltyReply = (res, e) => res.status(e.status || 500).json({ error: e.message, code: e.code && String(e.code).startsWith('loyalty_') ? e.code : undefined });

app.get('/delivery/config', (req, res) => res.json(delivery.publicConfig()));
app.get('/loyalty/config', (req, res) => res.json({ enabled: loyalty.enabled, pointsPerDollar: loyalty.pointsPerDollar, rewardPoints: loyalty.rewardPoints, rewardCents: loyalty.rewardCents, minFoodCents: MIN_FOOD_AFTER_REWARD }));
app.post('/loyalty/join', loyaltyOn, (req, res) => {
  if (loyaltyLimited(req, res)) return;
  try { const b = req.body || {}; res.status(201).json({ member: loyalty.join(b.phone, b.name, b.pin) }); } catch (e) { loyaltyReply(res, e); }
});
app.post('/loyalty/balance', loyaltyOn, (req, res) => {
  if (loyaltyLimited(req, res)) return;
  try { const b = req.body || {}; res.json({ member: loyalty.verify(b.phone, b.pin) }); } catch (e) { loyaltyReply(res, e); }
});

/* ══════════════════════════════════════════
   GIFT CARDS — off unless GIFTCARDS=on. See giftcards.js.
   ══════════════════════════════════════════ */
const giftcards = createGiftCards(
  dataPath('GIFTCARD_DATA_FILE', 'giftcards.json'),
  { enabled: /^(on|true|1|yes)$/i.test(process.env.GIFTCARDS || ''),
    minCents: Number(process.env.GIFTCARD_MIN_CENTS) || 500, holdMs: Number(process.env.GIFTCARD_HOLD_MS) || undefined, maxCents: Number(process.env.GIFTCARD_MAX_CENTS) || 50000 });
const giftHits = new Map();          // per-IP limiter for anything that guesses at codes
function giftLimited(req, res) {
  const t = Date.now(), rec = giftHits.get(req.ip) || { start: t, n: 0 };
  if (t - rec.start > 60000) { rec.start = t; rec.n = 0; }
  rec.n++; giftHits.set(req.ip, rec);
  if (rec.n > (Number(process.env.GIFTCARD_RATE_PER_MIN) || 12)) { res.status(429).json({ error: 'Too many tries. Please wait a minute.' }); return true; }
  return false;
}
setInterval(() => { const c = Date.now() - 120000; giftHits.forEach((r, ip) => { if (r.start < c) giftHits.delete(ip); }); }, 60000).unref();
const giftOn = (req, res, next) => giftcards.enabled ? next() : res.status(404).json({ error: 'Gift cards are not turned on.' });
const giftReply = (res, err) => res.status(err.status || 500).json({ error: err.message, code: err.code || undefined });   // also used for loyalty errors, whose codes start with loyalty_
const giftFail = (res, status, code, message) => res.status(status).json({ error: message, code });
const MIN_CHARGE_CENTS = 50;         // Stripe cannot charge less than $0.50

/** Hold gift card money for an order that will be finished with another payment. Returns { giftCents, dueCents }. */
function planGift(code, totalCents) {
  const card = giftcards.balance(code);
  if (card.balanceCents <= 0) { const e = new Error('That gift card has no balance left.'); e.status = 409; e.code = 'empty'; throw e; }
  const giftCents = Math.min(card.balanceCents, totalCents);
  return { giftCents, dueCents: totalCents - giftCents };
}

app.get('/giftcards/config', (req, res) => res.json({
  enabled: giftcards.enabled, purchase: giftcards.enabled && !!stripe, minCents: giftcards.minCents, maxCents: giftcards.maxCents,
}));

app.post('/giftcards/balance', giftOn, (req, res) => {
  if (giftLimited(req, res)) return;
  try { res.json({ card: giftcards.balance(req.body && req.body.code) }); } catch (e) { giftReply(res, e); }
});

/* An order the gift card covers in full — no other payment needed. */
app.post('/giftcards/pay-order', giftOn, (req, res) => {
  if (giftLimited(req, res)) return;
  try {
    const { items, coupon, tipCents, expectedCents, giftCode, orderNum, partial, loyalty: lo, delivery: dl } = req.body || {};
    if (lo && loyaltyLimited(req, res)) return;
    const lctx = loyaltyCtx(lo);
    const t = computeServerTotal(items, { coupon, tipCents, expectedCents, reward: lctx && lctx.reward, delivery: deliveryFn(dl) });
    const { giftCents } = planGift(giftCode, t.totalCents);
    // partial: true takes what the card has now and the guest pays the rest at the counter.
    if (giftCents < t.totalCents && partial !== true) return giftFail(res, 409, 'not_covering', 'That gift card does not cover the whole order. Pay the rest another way.');
    if (partial === true && lctx && lctx.points > 0) return giftFail(res, 409, 'loyalty_no_counter', 'Rewards cannot be used when paying at the counter. Remove the reward or pay by card.');
    const card = giftcards.redeem(giftCode, giftCents, { ref: 'order ' + String(orderNum || '').slice(0, 20) });
    if (giftCents === t.totalCents) {                  // paid in full by gift card: record it in the POS now
      const gref = 'gift:' + crypto.randomBytes(8).toString('hex');
      posPending(gref, req, t, { method: 'giftcard', giftCents, giftCode: giftcards.normalizeCode(giftCode) });
      posRecord(gref, {});
    }
    let earned = 0;
    if (lctx && giftCents === t.totalCents) {          // the order is fully paid: spend the reward points, then award new ones
      if (lctx.points > 0) loyalty.spend(lctx.phone, lctx.points, 'order ' + String(orderNum || '').slice(0, 20));
      earned = loyalty.earn(lctx.phone, loyalty.pointsFor(t.taxableCents), 'gc-' + crypto.randomBytes(8).toString('hex'));
    }
    res.json({ ok: true, paidCents: giftCents, dueCents: t.totalCents - giftCents, balanceCents: card.balanceCents, last4: card.last4, earnedPoints: earned });
  } catch (e) { giftReply(res, e); }
});

/* Give back the gift card / reward points held for a card payment that was abandoned (only while that payment has not succeeded). */
async function dropHolds(paymentIntentId, { giftCode, phone } = {}) {
  if (typeof paymentIntentId !== 'string') return false;
  const ref = 'pi:' + paymentIntentId;
  const gh = giftCode && giftcards.enabled ? giftcards.holdOf(ref) : null;
  const lh = phone && loyalty.enabled ? loyalty.holdOf(ref) : null;
  const giftMine = gh && !gh.committed && gh.card === giftcards.normalizeCode(giftCode);
  const loyMine = lh && !lh.committed && lh.phone === loyalty.normPhone(phone);
  if (!giftMine && !loyMine) return false;
  try { if (stripe) await stripe.paymentIntents.cancel(paymentIntentId); } catch (e) { return false; }   // already paid or gone: the sweeper settles it
  if (giftMine) giftcards.release(ref);
  if (loyMine) loyalty.release(ref);
  return true;
}
const dropGiftHold = (pi, giftCode) => dropHolds(pi, { giftCode });
app.post('/order-hold/cancel', async (req, res) => {
  if (loyaltyLimited(req, res)) return;
  const { paymentIntentId, giftCode, phone } = req.body || {};
  res.json({ released: await dropHolds(paymentIntentId, { giftCode, phone }) });
});
app.post('/giftcards/cancel-hold', giftOn, async (req, res) => {
  if (giftLimited(req, res)) return;
  const { paymentIntentId, giftCode } = req.body || {};
  res.json({ released: await dropHolds(paymentIntentId, { giftCode }) });
});

/* After a card payment succeeds the page calls this: keep the gift card money, keep the reward points, award the new points.
   The sweeper does the same if the page never calls. */
async function settleOrderPayment(pi) {
  const ref = 'pi:' + pi.id, meta = pi.metadata || {};
  if (meta.type === 'giftcard') return { committed: false, earned: 0 };
  posRecord('stripe:' + pi.id, { stripe_pi: pi.id });
  const committed = giftcards.enabled ? giftcards.commit(ref) : false;
  let earned = 0;
  if (loyalty.enabled && meta.loyaltyPhone) {
    loyalty.commit(ref);
    earned = loyalty.earn(meta.loyaltyPhone, Number(meta.earnPoints) || 0, ref);
  }
  return { committed, earned };
}
app.post('/order-finalize', async (req, res) => {
  try {
    const { paymentIntentId } = req.body || {};
    if (typeof paymentIntentId !== 'string' || !stripe) return res.status(400).json({ error: 'Missing payment.' });
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (pi.status !== 'succeeded') return res.status(409).json({ error: 'That payment has not completed.' });
    res.json(await settleOrderPayment(pi));
  } catch (e) { giftReply(res, e); }
});

/* The page calls this after a card payment succeeds; the sweeper does the same if it never does. */
app.post('/giftcards/finalize', giftOn, async (req, res) => {
  try {
    const { paymentIntentId } = req.body || {};
    if (typeof paymentIntentId !== 'string' || !stripe) return res.status(400).json({ error: 'Missing payment.' });
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (pi.status !== 'succeeded') return res.status(409).json({ error: 'That payment has not completed.' });
    res.json({ committed: giftcards.commit('pi:' + pi.id) });
  } catch (e) { giftReply(res, e); }
});

/* Buying a gift card online (card payment through Stripe). */
app.post('/giftcards/purchase-intent', giftOn, async (req, res) => {
  if (!stripe) return res.status(503).json({ error: 'Online gift card sales need Stripe to be set up.' });
  try {
    const { amountCents, from, to } = req.body || {};
    if (!Number.isInteger(amountCents) || amountCents < giftcards.minCents || amountCents > giftcards.maxCents)
      return res.status(400).json({ error: `Choose an amount from $${(giftcards.minCents / 100).toFixed(2)} to $${(giftcards.maxCents / 100).toFixed(2)}.` });
    const pi = await stripe.paymentIntents.create({
      amount: amountCents, currency: 'usd', automatic_payment_methods: { enabled: true },
      metadata: { type: 'giftcard', from: String(from || '').slice(0, 60), to: String(to || '').slice(0, 60) },
    });
    res.json({ clientSecret: pi.client_secret, paymentIntentId: pi.id });
  } catch (e) { console.error('[Gift] purchase-intent failed:', e.message); giftReply(res, e); }
});
app.post('/giftcards/purchase-complete', giftOn, async (req, res) => {
  if (giftLimited(req, res)) return;
  try {
    const { paymentIntentId } = req.body || {};
    if (typeof paymentIntentId !== 'string' || !stripe) return res.status(400).json({ error: 'Missing payment.' });
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (!pi.metadata || pi.metadata.type !== 'giftcard') return res.status(400).json({ error: 'That payment was not for a gift card.' });
    if (pi.status !== 'succeeded') return res.status(409).json({ error: 'That payment has not completed.' });
    const card = giftcards.issueForPurchase(pi.id, pi.amount, { from: pi.metadata.from, to: pi.metadata.to });
    res.json({ card });
  } catch (e) { giftReply(res, e); }
});

/* Settle gift card money / reward points held for payments that never finished: kept if the payment went through, given back if not. */
async function sweepGiftHolds() {
  if (!stripe || (!giftcards.enabled && !loyalty.enabled)) return;
  const stale = [...(giftcards.enabled ? giftcards.staleHolds() : []), ...(loyalty.enabled ? loyalty.staleHolds() : [])];
  for (const h of stale) {
    if (!h.ref.startsWith('pi:')) continue;
    try {
      const pi = await stripe.paymentIntents.retrieve(h.ref.slice(3));
      if (pi.status === 'succeeded') await settleOrderPayment(pi);
      else {
        if (pi.status !== 'canceled') { try { await stripe.paymentIntents.cancel(pi.id); } catch { /* ignore */ } }
        giftcards.release(h.ref); loyalty.release(h.ref);
      }
    } catch (e) { console.error('[Hold] sweep skipped', h.ref, e.message); }   // try again next time
  }
  giftcards.prune(); loyalty.prune();
}
setInterval(sweepGiftHolds, Number(process.env.GIFTCARD_SWEEP_MS) || 5 * 60 * 1000).unref();

/* Online orders for the POS: card payments whose page never came back are checked with Stripe here.
   Paid → recorded in the POS; cancelled, or still unpaid after a day → forgotten. */
async function sweepPosPending() {
  if (!pos || !pos.enabled) return;
  for (const p of pos.listPending(2 * 60 * 1000)) {
    const old = Date.now() - p.created_at > 24 * 3600 * 1000;
    try {
      if (p.ref.startsWith('stripe:') && stripe) {
        const pi = await stripe.paymentIntents.retrieve(p.ref.slice(7));
        if (pi.status === 'succeeded') posRecord(p.ref, { stripe_pi: pi.id });
        else if (pi.status === 'canceled' || old) pos.dropPending(p.ref);
      } else if (old) pos.dropPending(p.ref);          // PayPal is recorded at capture; one never captured is dropped
    } catch (e) { if (old) pos.dropPending(p.ref); }
  }
}
setInterval(sweepPosPending, Number(process.env.POS_ONLINE_SWEEP_MS) || 3 * 60 * 1000).unref();

/* Check a coupon code (the page uses this to show the discount). Rate-limited per IP. */
const couponHits = new Map();
app.post('/validate-coupon', (req, res) => {
  const now = Date.now(), rec = couponHits.get(req.ip) || { start: now, n: 0 };
  if (now - rec.start > 60000) { rec.start = now; rec.n = 0; }
  rec.n++; couponHits.set(req.ip, rec);
  if (rec.n > 20) return res.status(429).json({ valid: false, error: 'Too many tries. Please wait a minute.' });
  const coupon = findCoupon(req.body && req.body.code);
  if (!coupon) return res.status(404).json({ valid: false, error: 'That coupon code is not valid.' });
  res.json({ valid: true, code: coupon.code, type: coupon.type, value: coupon.value, minCents: coupon.minCents });
});
setInterval(() => { const cutoff = Date.now() - 120000; couponHits.forEach((r, ip) => { if (r.start < cutoff) couponHits.delete(ip); }); }, 60000).unref();

/* ══════════════════════════════════════════
   STRIPE — create a PaymentIntent
   ══════════════════════════════════════════ */
app.post('/create-payment-intent', async (req, res) => {
  if (!stripe) {
    return res.status(500).json({ error: 'Stripe is not configured on this server (missing STRIPE_SECRET_KEY in .env).' });
  }
  try {
    const { items, customerName, orderNum, paymentMethod, coupon, tipCents, expectedCents, giftCode, replaces, loyalty: lo, delivery: dl } = req.body;
    if (giftCode && !giftcards.enabled) return res.status(400).json({ error: 'Gift cards are not turned on.' });
    if (giftCode && giftLimited(req, res)) return;
    if (lo && lo.phone && loyaltyLimited(req, res)) return;
    if (replaces) await dropHolds(replaces, { giftCode, phone: lo && lo.phone });     // a retry replaces the guest's earlier, unfinished attempt
    const lctx = loyaltyCtx(lo);
    const t = computeServerTotal(items, { coupon, tipCents, expectedCents, reward: lctx && lctx.reward, delivery: deliveryFn(dl) }); // server decides the price, not the browser
    let amountCents = t.totalCents, giftCents = 0;
    const earnPoints = lctx ? loyalty.pointsFor(t.taxableCents) : 0;
    if (giftCode) {
      const plan = planGift(giftCode, t.totalCents);
      if (plan.dueCents === 0) return giftFail(res, 409, 'covers_whole', 'That gift card covers the whole order. Pay with the gift card instead.');
      if (plan.dueCents < MIN_CHARGE_CENTS) return giftFail(res, 409, 'remainder_small', 'After the gift card, less than $0.50 would be left to charge. Add something to your order or pay another way.');
      giftCents = plan.giftCents; amountCents = plan.dueCents;
    }
    if (amountCents < MIN_CHARGE_CENTS) return giftFail(res, 409, 'remainder_small', 'Less than $0.50 would be left to charge. Add something to your order or pay another way.');

    const paymentIntent = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: 'usd',
      metadata: {
        customerName: customerName || '',
        orderNum: orderNum || '',
        paymentMethod: paymentMethod || '',
        coupon: t.coupon,
        discount: t.discount.toFixed(2),
        tip: t.tip.toFixed(2),
        giftCents: String(giftCents),
        giftCard: giftCents ? giftcards.normalizeCode(giftCode).slice(-4) : '',
        loyaltyPhone: lctx ? lctx.phone : '',
        loyaltyPoints: String(lctx ? lctx.points : 0),
        reward: t.reward.toFixed(2),
        earnPoints: String(earnPoints),
        delivery: dl && delivery.enabled ? 'yes' : '',
        deliveryFee: (t.deliveryCents / 100).toFixed(2),
        deliveryZip: dl && delivery.enabled ? String(dl.zip || '').slice(0, 10) : '',
      },
      automatic_payment_methods: { enabled: true },
    });
    const ref = 'pi:' + paymentIntent.id;
    const undo = async (code, msg) => {
      giftcards.release(ref); loyalty.release(ref);
      try { await stripe.paymentIntents.cancel(paymentIntent.id); } catch { /* ignore */ }
      return giftFail(res, 409, code, msg);
    };
    if (lctx && lctx.points > 0) {            // reserve the reward points against this payment
      try { loyalty.hold(lctx.phone, lctx.points, ref); } catch (e) { return undo('loyalty_insufficient', 'You do not have enough points for that reward.'); }
    }
    if (giftCents) {                           // reserve the gift card money; if the balance moved in the meantime, start over
      let held;
      try { held = giftcards.hold(giftCode, giftCents, ref); } catch (e) { held = null; }
      if (!held || held.cents !== giftCents) return undo('changed', 'The gift card balance changed. Please try again.');
    }
    posPending('stripe:' + paymentIntent.id, req, t, { method: 'card', giftCents, giftCode: giftCents ? giftcards.normalizeCode(giftCode) : '' });
    res.json({ clientSecret: paymentIntent.client_secret, amountCents, giftCents, rewardCents: Math.round(t.reward * 100), rewardPoints: lctx ? lctx.points : 0, earnPoints, paymentIntentId: paymentIntent.id });
  } catch (err) {
    console.error('[Stripe] create-payment-intent failed:', err.message);
    res.status(errStatus(err)).json({ error: err.message, code: err.code && typeof err.code === 'string' && err.status ? err.code : undefined });   // gift and rewards errors carry a code the page translates
  }
});

/* ══════════════════════════════════════════
   PAYPAL — OAuth2 + order create/capture
   ══════════════════════════════════════════ */
const PAYPAL_API = process.env.PAYPAL_ENV === 'live'
  ? 'https://api-m.paypal.com'
  : 'https://api-m.sandbox.paypal.com';

async function getPayPalAccessToken() {
  if (!process.env.PAYPAL_CLIENT_ID || !process.env.PAYPAL_CLIENT_SECRET) {
    throw new Error('PayPal is not configured on this server (missing PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET in .env).');
  }
  const auth = Buffer.from(`${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`).toString('base64');
  const res = await fetch(`${PAYPAL_API}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error_description || 'PayPal authentication failed');
  return data.access_token;
}

app.post('/create-paypal-order', async (req, res) => {
  try {
    const { items, orderNum, coupon, tipCents, expectedCents, giftCode, delivery: dl } = req.body;
    if (giftCode) return giftFail(res, 400, 'no_paypal', 'Gift cards cannot be combined with PayPal. Pay the rest by card or at the counter.');
    if (req.body.loyalty && Number(req.body.loyalty.rewards) > 0) return giftFail(res, 400, 'loyalty_no_paypal', 'Rewards cannot be used with PayPal. Pay by card instead.');
    const pt = computeServerTotal(items, { coupon, tipCents, expectedCents, delivery: deliveryFn(dl) }); // server decides the price, not the browser
    const { total } = pt;

    const accessToken = await getPayPalAccessToken();
    const orderRes = await fetch(`${PAYPAL_API}/v2/checkout/orders`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        intent: 'CAPTURE',
        purchase_units: [{
          reference_id: orderNum || undefined,
          amount: { currency_code: 'USD', value: total.toFixed(2) },
        }],
      }),
    });
    const order = await orderRes.json();
    if (!orderRes.ok) throw new Error(order.message || 'PayPal order creation failed');
    posPending('paypal:' + order.id, req, pt, { method: 'paypal' });
    res.json({ orderID: order.id });
  } catch (err) {
    console.error('[PayPal] create-order failed:', err.message);
    res.status(errStatus(err)).json({ error: err.message, code: err.code && err.status ? err.code : undefined });
  }
});

app.post('/capture-paypal-order', async (req, res) => {
  try {
    const { orderID } = req.body;
    if (!orderID) return res.status(400).json({ error: 'Missing orderID' });

    const accessToken = await getPayPalAccessToken();
    const captureRes = await fetch(`${PAYPAL_API}/v2/checkout/orders/${orderID}/capture`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    });
    const capture = await captureRes.json();
    if (!captureRes.ok) throw new Error(capture.message || 'PayPal capture failed');

    const captureId = capture.purchase_units
      && capture.purchase_units[0]
      && capture.purchase_units[0].payments
      && capture.purchase_units[0].payments.captures
      && capture.purchase_units[0].payments.captures[0]
      && capture.purchase_units[0].payments.captures[0].id;

    if (capture.status === 'COMPLETED') posRecord('paypal:' + orderID, { paypalCapture: captureId });
    res.json({ status: capture.status, captureId });
  } catch (err) {
    console.error('[PayPal] capture-order failed:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/* ══════════════════════════════════════════
   SMS — table-ready waitlist texts and order-ready pickup texts
   ─────────────────────────────────────────
   Off by default on the client side (staff toggle in kitchen.html),
   and this endpoint itself does nothing but return a clear error if
   Twilio isn't configured — so an unconfigured server can't
   accidentally be made to send texts even if someone flips the
   client-side toggle without setting this up.
   ══════════════════════════════════════════ */
function isValidPhone(phone) {
  // Lenient check — accepts common US formats and E.164. Real validation
  // (and normalization to E.164) happens on Twilio's side when it sends;
  // this is just enough to reject obviously-wrong input early.
  return typeof phone === 'string' && phone.replace(/[^0-9]/g, '').length >= 10;
}

async function sendSmsMessage(to, message) {
  const result = await twilioClient.messages.create({
    to, from: process.env.TWILIO_FROM_NUMBER, body: message.trim(),
  });
  return { sid: result.sid, status: result.status };
}

app.post('/send-sms', async (req, res) => {
  if (!twilioClient) {
    return res.status(500).json({ error: 'SMS is not configured on this server (missing TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN in .env).' });
  }
  if (!process.env.TWILIO_FROM_NUMBER) {
    return res.status(500).json({ error: 'SMS is not configured on this server (missing TWILIO_FROM_NUMBER in .env).' });
  }
  try {
    const { to, message } = req.body;
    if (!isValidPhone(to)) return res.status(400).json({ error: 'Invalid phone number' });
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'Missing message' });
    }
    res.json(await sendSmsMessage(to, message));
  } catch (err) {
    console.error('[SMS] send-sms failed:', err.message);
    res.status(500).json({ error: err.message });
  }
});

/* ══════════════════════════════════════════
   LIVE SYNC — shares orders/state between guest phones and
   kitchen tablets. Off unless SYNC_VENUES is set in .env.
   See sync.js and README.md.
   ══════════════════════════════════════════ */
const sync = mountSync(app, { counterOnly: !!stage, venues: process.env.SYNC_VENUES, dataFile: dataPath('SYNC_DATA_FILE', 'sync-store.json'),
  onListItem: (key, prev, next) => {
    if (key !== 'soreal_kitchen_orders') return;
    if (invHooks.impl) invHooks.impl.onKitchenOrder(prev, next);
    if (posHooks.onTicket) posHooks.onTicket(prev, next);          // pay-at-counter tickets → open POS tabs (see "ORDERS IN THE POS")
  } });

/* ══════════════════════════════════════════
   MENU — guests read it; staff (kitchen screen) edit it
   ─────────────────────────────────────────
   Editing needs Live Sync, because the staff key is what proves the request comes from the kitchen.
   One menu per server: the staff key of POS_SYNC_VENUE (or the first SYNC_VENUES entry) is the one that works.
   ══════════════════════════════════════════ */
const menuVenue = process.env.POS_SYNC_VENUE || (sync.venues && sync.venues[0]) || null;
function requireMenuStaff(req, res, next) {
  if (!sync.enabled || !menuVenue) return res.status(503).json({ error: 'Menu editing needs Live Sync (set SYNC_VENUES in .env).' });
  if (!sync.isStaff(menuVenue, req.get('x-sync-key') || '')) return res.status(401).json({ error: 'Staff key required.' });
  next();
}
const menuReply = (res, fn) => { try { res.json(fn()); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } };
app.get('/menu', (req, res) => {
  const stock = invHooks.impl ? invHooks.impl.availability() : null;   // sold-out ids, and how many are left for items running low
  res.json({ ...menu.snapshot(), editable: !!(sync.enabled && menuVenue), ...(stock ? { soldOut: stock.soldOut, lowStock: stock.lowStock } : {}) });
});
app.post('/menu/items', requireMenuStaff, (req, res) => { try { res.status(201).json({ item: menu.addItem(req.body || {}), ...menu.snapshot() }); } catch (e) { res.status(e.status || 500).json({ error: e.message }); } });
app.patch('/menu/items/:id', requireMenuStaff, (req, res) => menuReply(res, () => ({ item: menu.updateItem(Number(req.params.id), req.body || {}), ...menu.snapshot() })));
app.delete('/menu/items/:id', requireMenuStaff, (req, res) => menuReply(res, () => ({ removed: menu.removeItem(Number(req.params.id)).id, ...menu.snapshot() })));

/* ══════════════════════════════════════════
   TABLE RESERVATIONS — off unless RESERVATIONS=on. See reservations.js.
   Staff actions use the same staff key as menu editing (kitchen screen).
   ══════════════════════════════════════════ */
const reservations = mountReservations(app, {
  enabled: /^(on|true|1|yes)$/i.test(process.env.RESERVATIONS || ''), env: process.env, file: dataPath('RESERVATIONS_DATA_FILE', 'reservations.json'), stripe,
  sendSms: twilioClient && process.env.TWILIO_FROM_NUMBER ? sendSmsMessage : null, isStaff: key => !!(menuVenue && sync.isStaff(menuVenue, key)),
  venueName: VENUE_NAME, publicUrl: process.env.PUBLIC_MENU_URL || '',
});

/* ══════════════════════════════════════════
   PROMOTIONS — scrolling strip along the bottom of the guest page / kiosk. Off unless PROMOS=on. See promos.js.
   Staff edit them on the kitchen screen with the same staff key as menu editing.
   ══════════════════════════════════════════ */
const promos = mountPromos(app, {
  enabled: /^(on|true|1|yes)$/i.test(process.env.PROMOS || ''), file: dataPath('PROMOS_DATA_FILE', 'promos.json'),
  tz: process.env.PROMOS_TZ || process.env.REPORTS_TZ || process.env.RESERVATIONS_TZ || 'America/New_York',
  kioskOnly: /^(on|true|1|yes)$/i.test(process.env.PROMOS_KIOSK_ONLY || ''), isStaff: key => !!(menuVenue && sync.isStaff(menuVenue, key)),
});

/* ══════════════════════════════════════════
   GUEST HOME PAGE EXTRAS — events, news/offers sign-ups, celebration requests (home.html). See community.js.
   Staff manage them on the kitchen screen (Guests panel) with the same staff key as menu editing.
   ══════════════════════════════════════════ */
const community = mountCommunity(app, {
  enabled: !/^(off|false|0|no)$/i.test(process.env.COMMUNITY || ''), file: dataPath('COMMUNITY_DATA_FILE', 'community.json'),
  tz: process.env.PROMOS_TZ || process.env.REPORTS_TZ || process.env.RESERVATIONS_TZ || 'America/New_York',
  isStaff: key => !!(menuVenue && sync.isStaff(menuVenue, key)),
  onRequest: r => {                     // optional text to the café for each new celebration request
    const to = process.env.COMMUNITY_NOTIFY_SMS;
    if (!to || !twilioClient || !process.env.TWILIO_FROM_NUMBER) return;
    sendSmsMessage(to, `New ${r.occasion} request at ${VENUE_NAME}: ${r.name}, ${r.guests} guests on ${r.date}${r.time ? ' ' + r.time : ''}. See the kitchen screen → Guests.`)
      .catch(e => console.error('[Community] text failed:', e.message));
  },
});

/* ══════════════════════════════════════════
   POS — counter/tablet point of sale (pos.html). Off unless
   POS_MANAGER_PIN is set in .env. See pos.js and README.md.
   ══════════════════════════════════════════ */
const posSyncVenue = process.env.POS_SYNC_VENUE || (sync.venues && sync.venues[0]) || null;
const pos = mountPos(app, {
  tz: process.env.REPORTS_TZ || process.env.RESERVATIONS_TZ,
  managerPin: process.env.POS_MANAGER_PIN,
  dbFile: dataPath('POS_DB_FILE', 'pos.db'),
  taxRate: TAX_RATE,
  stripe,
  giftcards,
  loyalty,
  employees: { enabled: /^(on|true|1|yes)$/i.test(process.env.EMPLOYEES || ''), phoneClock: /^(on|true|1|yes)$/i.test(process.env.EMPLOYEE_PHONE_CLOCK || ''), overtimeHours: process.env.EMPLOYEE_OVERTIME_HOURS, overtimeMultiplier: process.env.EMPLOYEE_OVERTIME_MULT, maxShiftHours: process.env.EMPLOYEE_MAX_SHIFT_HOURS },
  analytics: { enabled: /^(on|true|1|yes)$/i.test(process.env.ANALYTICS || '') },
  invoices: { enabled: /^(on|true|1|yes)$/i.test(process.env.INVOICES || ''), prefix: process.env.INVOICE_PREFIX, termsDays: process.env.INVOICE_TERMS_DAYS,
    businessName: process.env.INVOICE_BUSINESS_NAME, address: process.env.INVOICE_BUSINESS_ADDRESS, phone: process.env.INVOICE_BUSINESS_PHONE, email: process.env.INVOICE_BUSINESS_EMAIL,
    taxId: process.env.INVOICE_BUSINESS_TAX_ID, paymentInstructions: process.env.INVOICE_PAYMENT_INSTRUCTIONS, footer: process.env.INVOICE_FOOTER },
  testMode: !!(process.env.STRIPE_SECRET_KEY || '').startsWith('sk_test'),
  venueName: VENUE_NAME,
  kitchen: posSyncVenue && sync.enabled ? { upsert: (items) => sync.upsert(posSyncVenue, 'soreal_kitchen_orders', items), list: () => sync.list(posSyncVenue, 'soreal_kitchen_orders') } : null,
  delivery,
  inventory: { enabled: invOn, hooks: invHooks },
  sendSms: twilioClient && process.env.TWILIO_FROM_NUMBER ? sendSmsMessage : null,
});

/* ══════════════════════════════════════════
   KITCHEN "Cash / Card" → POS SALE
   The kitchen screen's buttons on a pay-at-counter ticket. Employee session required.
   The server takes the ticket from its own Live Sync copy and prices it from the menu, records a
   closed POS tab with the payment (so it is in the sales reports and the cash drawer), then marks the
   ticket paid for every screen. Undo voids that sale. No local payment fallback.
   ══════════════════════════════════════════ */
const KITCHEN_KEY = 'soreal_kitchen_orders';
/** What the POS needs from a kiosk ticket, checked by the server: coupon (by code), gift card part (by the card's ledger), tip. */
function ticketExtras(order) {
  const claimed = Math.round((Number(order.giftCard) || 0) * 100);
  const giftOk = claimed > 0 && giftcards.enabled ? Math.min(claimed, giftcards.redeemedForOrder(order.orderNum, order.giftCardLast4, (Number(order.placedAt) || Date.now()) - 6 * 3600 * 1000)) : 0;
  const coupon = order.couponCode ? findCoupon(order.couponCode) : null;
  const tipCents = Math.round((Number(order.tip) || 0) * 100);
  return { tipCents: Number.isFinite(tipCents) && tipCents > 0 ? Math.min(tipCents, MAX_TIP_CENTS) : 0,
    couponCents: coupon ? sub => couponDiscountCents(coupon, sub) : null, giftCents: giftOk, giftLast4: order.giftCardLast4, giftUnverified: claimed > 0 && giftOk < claimed };
}
if (pos.enabled) posHooks.onTicket = (prev, next) => {
  try {
    if (!prev && next.payment === 'pay-at-counter' && !next.paid) pos.ticketToTab(next, ticketExtras(next));       // new kiosk / QR order to pay at the counter → open POS tab
    else if (next.status === 'cancelled' && (!prev || prev.status !== 'cancelled')) pos.ticketCancelled(next.id);
  } catch (e) { console.warn(`[POS] ticket ${next.orderNum || next.id} not added to the POS: ${e.message}`); }
};
function paymentAccess(undo) {
  return (req,res,next)=>{
    if (!pos.enabled) return res.status(503).json({error:'pos_off',message:'POS unavailable.'});
    pos.authenticate(req,res,()=>{
      if (req.user.role==='manager' || (!undo && req.user.role==='cashier')) return next();
      res.status(403).json({error:'role_denied',message:undo?'Manager required.':'Cashier or manager required.'});
    });
  };
}
function kitchenTicket(req, res) {
  if (!pos.enabled) { res.status(503).json({ error: 'pos_off', message: 'The POS is not turned on, so this was not recorded as a sale.' }); return null; }
  const order = sync.list(posSyncVenue, KITCHEN_KEY).find(o => o.id === req.params.id);
  if (!order) { res.status(404).json({ error: 'not_found', message: 'That ticket was not found on the server.' }); return null; }
  return order;
}
const kitchenFail = (res, e) => res.status(e.status || 500).json({ error: e.code || 'server_error', message: e.status ? e.message : 'Something went wrong.' });
app.post('/kitchen/orders/:id/collect', paymentAccess(false), (req, res) => {
  const order = kitchenTicket(req, res); if (!order) return;
  try {
    const method = req.body && req.body.method;
    if (order.payment === 'pos') return res.status(409).json({ error: 'pos_tab', message: 'This order is a POS tab: take payment in the POS.' });
    if (order.paid && !order.collected && order.payment !== 'pay-at-counter') return res.status(409).json({ error: 'paid_online', message: 'This order was already paid online.' });
    if (order.payment !== 'pay-at-counter' || order.status==='cancelled')
      return res.status(409).json({error:'not_collectible',message:'Check the ticket in POS.'});
    const x = ticketExtras(order);           // a gift card part-payment only counts if the card's own ledger shows it for this order
    const r = pos.kitchenSale(order, method, x, req.user.id);
    const updated = { ...order, paid: true, collected: { method: r.method, at: Date.now(), tabId: r.tabId, amount: (r.amountCents / 100).toFixed(2), tip: (r.tipCents / 100).toFixed(2), ...(r.inPos ? { inPos: true } : {}) } };
    if (r.already && order.collected) updated.collected = order.collected;
    if (!sync.upsert(posSyncVenue, KITCHEN_KEY, [updated]))
      return res.status(503).json({error:'sync_failed',message:'Verify the sale in POS before retrying.'});
    res.json({ order: updated, sale: r, giftUnverified: x.giftUnverified });
  } catch (e) { kitchenFail(res, e); }
});
app.post('/kitchen/orders/:id/uncollect', paymentAccess(true), (req, res) => {
  const order = kitchenTicket(req, res); if (!order) return;
  try {
    if (order.payment!=='pay-at-counter' || !order.collected?.tabId || order.collected.inPos)
      return res.status(409).json({error:'no_kitchen_sale',message:'Check this payment in POS.'});
    const r = pos.kitchenUndo(order.id, req.user.id);
    if (r.already) return res.status(409).json({error:'check_pos',message:'Verify the payment in POS.'});
    const { collected, ...rest } = order;
    const updated = { ...rest, paid: false };
    if (!sync.upsert(posSyncVenue, KITCHEN_KEY, [updated]))
      return res.status(503).json({error:'sync_failed',message:'Verify the sale in POS before retrying.'});
    res.json({ order: updated, undo: r });
  } catch (e) { kitchenFail(res, e); }
});

/* Optional: serve the app's HTML/JS/media from this same server (set
   STATIC_DIR in .env to a folder that holds ONLY public files — never this
   server folder, which contains .env). Handy so guests and staff load the
   pages and the sync API from one address. */
if (stage) {
  if (!pos.enabled || !sync.enabled || menuInfo.venue !== stage.venue) throw new Error('Venue startup mismatch');
  const fs = require('node:fs');
  const probe = pos.db.prepare('SELECT 1 AS ok FROM users LIMIT 1');
  app.use((req,res,next) => { res.set('Cache-Control','no-store'); next(); });
  app.get('/venue.js', (req,res) => res.type('js').send((req.guestStorage ? 'window.XRP_GUEST_STORE='+JSON.stringify(req.guestStorage)+';\n' : '')+stage.script));
  app.get('/readyz', (req,res) => {
    try {
      if (stage.persistent && !fs.statSync(path.join(DATA_DIR,'pos.db')).size) throw Error('Missing database');
      fs.accessSync(DATA_DIR,fs.constants.W_OK);
      if (sync.healthy() && fs.readFileSync(stage.marker,'utf8') === stage.venue && probe.get().ok === 1)
        return res.json({ok:true,venue:stage.venue,mode:'staging',...(stage.persistent ? {storage:'persistent'} : {})});
    } catch { /* report unavailable without exposing paths */ }
    res.status(503).json({ok:false});
  });
  app.get('/', (req,res) => res.redirect('/home.html'));
}
if (process.env.STATIC_DIR) {
  const dir = path.resolve(__dirname, process.env.STATIC_DIR);
  if (__dirname === dir || __dirname.startsWith(dir + path.sep)) {
    console.error('STATIC_DIR must not contain the server folder (it holds your .env). Static hosting disabled.');
  } else {
    app.use(express.static(dir));
    console.log(`Serving static files from ${dir}`);
  }
}

/* ══════════════════════════════════════════
   HEALTH CHECK
   ══════════════════════════════════════════ */
app.get('/health', (req, res) => {
  res.json({
    ok: true,
    stripeConfigured: !!stripe,
    paypalConfigured: !!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET),
    smsConfigured: !!(twilioClient && process.env.TWILIO_FROM_NUMBER),
    syncConfigured: sync.enabled,
    posConfigured: pos.enabled,
    giftCardsConfigured: giftcards.enabled,
    deliveryConfigured: delivery.enabled,
    inventoryConfigured: !!invHooks.impl,
    reservationsConfigured: !!reservations.enabled,
    promosConfigured: promos.enabled,
    communityConfigured: community.enabled,
    analyticsConfigured: /^(on|true|1|yes)$/i.test(process.env.ANALYTICS || '') && !!pos.enabled,
    employeesConfigured: /^(on|true|1|yes)$/i.test(process.env.EMPLOYEES || '') && !!pos.enabled,
    loyaltyConfigured: loyalty.enabled,
  });
});

const httpServer = app.listen({port: Number(PORT), ...(stage ? {host:stage.loopback ? '127.0.0.1' : '0.0.0.0'} : {})}, () => {
  if (stage) {
    if(stage.persistent) console.log('Persistent Ideal staging. Test transactions only.');
    console.log('XRP staging listening on port ' + PORT + ' for ' + stage.venue);
    return;
  }
  console.log(`${VENUE_NAME} payment server running on http://localhost:${PORT}`);
  console.log(`Venue: ${menuInfo.venue} (${menuInfo.items} menu items) · data in ${DATA_DIR}`);
  console.log(`Delivery: ${delivery.enabled ? 'ON (' + (delivery.zones.size ? delivery.zones.size + ' ZIP zone(s)' : 'flat fee') + ')' : 'off'}`);
  console.log(`Stripe configured: ${!!stripe}`);
  console.log(`PayPal configured: ${!!(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET)}`);
});

if (stage) {
  let stopping=false;
  function shutdown() {
    if (stopping) return;
    stopping=true;
    httpServer.close(()=>{
      try {
        sync.flush();
        pos.db.close();
        venueLock.close();
        console.log(JSON.stringify({event:'staging_stopped',venue:stage.venue,ok:true}));
        process.exit(0);
      } catch {
        console.error('Staging shutdown failed. Verify the venue stores before backup.');
        process.exit(1);
      }
    });
    httpServer.closeAllConnections();
  }
  process.on('SIGTERM',shutdown);
  process.on('SIGINT',shutdown);
}
