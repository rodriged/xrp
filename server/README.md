# Ideal Café — Payment Backend

A small Node/Express server that backs the Stripe and PayPal payment flows
in `kiosk.html`. Neither payment provider can be completed safely from
the browser alone — this server exists to keep secret keys off the client
and to make sure the *server*, not the guest's browser, decides what an
order actually costs.

## What this does

| Endpoint                  | Used for                                              |
|----------------------------|--------------------------------------------------------|
| `POST /create-payment-intent` | Stripe — creates a PaymentIntent for card/Apple Pay/Google Pay |
| `POST /create-paypal-order`   | PayPal — creates an order (server recalculates the price) |
| `POST /capture-paypal-order`  | PayPal — captures payment after the guest approves      |
| `POST /send-sms`              | Twilio — sends a text (table-ready waitlist, order-ready pickup) |
| `GET /sync/:venue/state`, `POST /sync/:venue/ops`, `GET /sync/:venue/events` | Live Sync — shares orders and settings between devices (see below) |
| `GET /health`                 | Quick check of what's configured                        |

**Price safety:** both the Stripe amount and the PayPal order total are
computed server-side from a `MENU_PRICES` table using only the item ids
and quantities the browser sends — never a dollar amount the browser
supplies directly. Keep `MENU_PRICES` in this file in sync with
`MENU_ITEMS` in `kiosk.html` whenever you edit the menu.

## Venues: one codebase, several cafés (white-label)

Everything that differs between cafés lives in one file per venue:
`public/venues/<id>.js` — name, colours, categories, menu, **option groups** (choices
with prices) and today's-specials defaults. The pages and the server read the **same**
file, so a venue's menu is written in exactly one place. Two venues ship:
`ideal` (Ideal Café & Creamery) and `soreal` (SoReal Café & Creamery).

**Which venue a page shows** (`public/venue.js`, first match wins):
1. `?venue=soreal` in the address (remembered on that device)
2. the first part of the host name: `soreal.example.com` → `soreal`
3. the venue last chosen on that device
4. `DEFAULT_VENUE` at the top of `public/venue.js` (`ideal`)

**Which venue a server runs:** `VENUE=soreal` in its `.env`.

**Run each venue as its own server** with its own `.env`, port, Stripe/Twilio keys and
`DATA_DIR`. Every data file (menu edits, Live Sync, POS database, gift cards, loyalty,
reservations, promos) goes in `DATA_DIR`, so nothing mixes. Two venues on one machine:

```bash
# server/.env.ideal                        # server/.env.soreal
VENUE=ideal                                VENUE=soreal
PORT=3001                                  PORT=3002
DATA_DIR=data                              DATA_DIR=data-soreal
SYNC_VENUES=ideal:<staff key>              SYNC_VENUES=soreal:<staff key>
...                                        ...
```

Start each with its own settings file: `ENV_FILE=.env.soreal node server.js`
(or `npm run start:soreal`). Without `ENV_FILE` the server reads `.env` as before, so the
existing Ideal setup keeps working unchanged. Settings already in the environment win.
A ready-to-fill `env.soreal.example` is included.

**Web addresses:** best is one subdomain per venue (`soreal.yourdomain.com` and
`ideal.yourdomain.com` serving the same `public/` folder): the venue is picked from the
name, each venue's browser data is naturally separate, and printed QR codes need nothing
extra. On a **shared** address, use `?venue=soreal&sync=https://api…&venue=soreal` links:
the pages keep each venue's saved data apart by itself (keys get a `soreal__` prefix;
Ideal's existing data is left where it is), and `qr.html` adds `venue=` to every code it prints.

**Option groups** (on an item: `"groups": [...]`, format at the top of `public/venue.js`):
`single` + `required` = pick exactly one (a base, a sauce, hot/iced); `multi` = any number,
optionally up to `max` (add-ons). Each choice has a price (`0`, `2`, even negative). The
kiosk / QR page and the POS show them as steps; the kitchen ticket and receipts list the
choices; **the server checks and prices every choice itself** — a missing required
choice, a made-up choice or two picks in a single group is refused.

**Add a venue:** copy `public/venues/ideal.js` to `public/venues/<id>.js`, edit it (each item
needs a unique whole-number `id`), add `<id>` to `VENUES` in `public/venue.js`, and start a
server with `VENUE=<id>` and its own `DATA_DIR`.

**Changing a menu later:** prices, names and descriptions can still be edited on the
kitchen screen (option groups are kept). Option groups and categories are edited in the
venue file; after that, delete `DATA_DIR/menu.json` (or edit it the same way) so the
server takes the new menu — the saved file wins once it exists. A `menu.json` saved by a
different venue is ignored with a warning.

## Setup

```bash
npm install
cp .env.example .env
```

Edit `.env` with your real keys:

- **Stripe** — get a secret key from https://dashboard.stripe.com/apikeys
  (use a `sk_test_...` key while testing, switch to `sk_live_...` when ready)
- **PayPal** — create an app at https://developer.paypal.com to get a
  Client ID and Secret (use your Sandbox app's credentials while testing)
- **Twilio** (SMS) — sign up at https://console.twilio.com; your Account
  SID and Auth Token are right on the dashboard's main page. You'll also
  need to buy a phone number to send from (a few dollars/month) and put
  it in `TWILIO_FROM_NUMBER` in E.164 format (e.g. `+15551234567`)

Then run it:

```bash
npm start
```

It listens on `http://localhost:3001` by default — this matches the
`SERVER` constant already set in `kiosk.html`. If you deploy this
somewhere other than localhost, update that constant to match.

## Turning payments on in the app

This server being available doesn't turn payments on by itself —
`kiosk.html` still respects the staff-controlled toggle in
`kitchen.html` (Tables panel → Payment Options). With the toggle off,
guests only see **Pay at the Counter**, same as always.

For the **PayPal button specifically** to render as PayPal's real,
working Checkout button (instead of the styled placeholder), you also
need to set a real `PAYPAL_CLIENT_ID` in `kiosk.html` itself (search
for `PAYPAL_CLIENT_ID` near the Stripe setup section). The Client ID is
safe to put directly in the client-side file — it's not a secret, unlike
the Client Secret, which only ever belongs in this server's `.env`.

**SMS works the same way** — off by default, with its own toggle in
`kitchen.html` (Tables panel → SMS Notifications). With it off, the
waitlist button and the "text me when ready" checkbox never appear to
guests. With it on but no Twilio configured here, sends just fail
quietly (logged server-side, never shown as an error to guests or
staff beyond a "text failed" toast).

## Live Sync (orders shared across devices)

Without this, `kiosk.html` and `kitchen.html` share data only through one
browser's localStorage, so a guest's phone and the kitchen tablet never see each
other. Live Sync fixes that. It is **off by default** and both pages behave
exactly as before until you switch it on.

**1. Turn it on in the server.** In `.env`, set one entry per venue:

```
SYNC_VENUES=ideal:pick-a-long-random-staff-key
```

The key must be 12+ characters. Restart the server. `GET /health` will show
`syncConfigured: true`. Data is saved to `data/sync-store.json` (change with
`SYNC_DATA_FILE`).

**2. Put `ideal-sync.js` next to `kiosk.html` and `kitchen.html`.** Both
pages already load it. If you want this server to host the pages too, set
`STATIC_DIR` to a folder containing only the public files (the two HTML pages,
`ideal-sync.js`, and your images and videos), never this server folder.

**3. Switch each device on once** (it remembers the setting):

| Device | Open this once |
|---|---|
| Kitchen tablet(s) | `kitchen.html?sync=https://your-server&venue=ideal&key=STAFF_KEY` |
| Guests (put it in the table QR code) | `kiosk.html?sync=https://your-server&venue=ideal` |

Use `sync=same` when the server hosts the pages. Add `?sync=off` to any page to
switch that device back to local-only. A small dot in the bottom-left of the
kitchen page shows the connection (green connected, red offline).

**What guests can and can't do.** Guests can place orders, join
or leave the waitlist, and read table status, wait time, specials and the payment
toggles. They cannot see other guests' names, phone numbers or notes, advance or
delete orders, or change any staff setting. Only a device with the staff key can.

**How conflicts are handled.** Orders, service calls and the waitlist merge by id,
so two phones ordering at the same moment both go through. Table status merges per
table. Single settings (table count, wait time, toggles, specials) are last-write-wins.
If the connection drops, changes are kept on the device and sent when it returns.

**Limits to know about.**
- Sync keys are shared secrets: use HTTPS in production, and treat the staff key like a password. The live-update stream passes the key in its URL, so don't log full URLs.
- When a kitchen tablet connects to a venue that already has data, the server's data replaces what that tablet had stored. A brand-new venue is seeded from the first kitchen tablet.
- Each venue's data lives in one JSON file on one server. That is fine for a café; it is not a database cluster.
- Guest order prices are display-only. Real payment amounts are still recalculated on the server from `MENU_PRICES`.

## Testing without spending real money

- Stripe: use their [test card numbers](https://docs.stripe.com/testing) (e.g. `4242 4242 4242 4242`)
- PayPal: use Sandbox buyer/seller test accounts, generated automatically
  in your PayPal Developer Dashboard, with `PAYPAL_ENV=sandbox` in `.env`

## Deploying

This is a plain Node/Express app — deploy it anywhere that runs Node
(a small VPS, Render, Railway, Fly.io, etc.). Whatever you choose:

- Set the same environment variables from `.env` in that platform's
  environment/secrets settings
- Make sure it's reachable over HTTPS in production (required by both
  Stripe and PayPal, and by browsers for payment APIs generally)
- Update the `SERVER` constant in `kiosk.html` to point at wherever
  this ends up running

## Ideal POS (counter / tablet)

`pos.html` is a tablet-friendly point of sale that reuses the café menu, sends tickets to the kitchen board, and takes cash and card payments. It is **off by default**.

**Turn it on**
1. Use Node 22.13 or newer (the POS stores data in SQLite via `node:sqlite`).
2. In `.env` set `POS_MANAGER_PIN` (4-8 digits). Optional: `POS_VENUE_NAME`, `POS_DB_FILE`, `POS_SYNC_VENUE`.
3. Start the server, then open `pos.html` (set `STATIC_DIR` to serve it from the same server, or open it with `?api=https://your-server`).
4. Sign in with the manager PIN, then add cashiers under **Staff**.

**What it does:** open tabs (table / takeout / delivery), add items with sugar and spice options, notes and a person name, send to kitchen (needs Live Sync), discounts, voids, cash with change, card payments, tips, split by person or evenly, printed receipts, optional text receipts (needs Twilio), refunds, a daily sales report, and an audit log. Prices always come from the server menu (`menu.js`), so keep it in step with `kiosk.html`. Cashiers can void unsent items freely; voiding sent items, discounts, refunds and voiding a tab need a manager PIN and a reason.

**Card payments:** use your Stripe secret key plus a Stripe Terminal smart reader (for example a BBPOS WisePOS E or Stripe S700) registered in the Stripe dashboard. Try a `sk_test_` key first.

**Honest limits (first version)**
- The card flow was tested against a simulated Stripe, not a real reader. Run test-mode payments on your own reader before going live.
- Cards need internet. There is no offline card mode.
- Printing uses the browser print dialog. There is no direct receipt-printer or cash-drawer support yet.
- Email receipts are not built. Kitchen status does not flow back to the POS.
- Payments are checked by polling, not Stripe webhooks.

## Tax, tips and coupon codes (kiosk.html)

- **Tax** (8.75%) shows in the order panel, payment step and review. It is charged on the subtotal after any coupon; tips are not taxed.
- **Tips** at checkout: No tip, 15%, 18%, 20% or a custom amount. Percent tips are worked out on the subtotal before the coupon and before tax. Tips are included in the card / PayPal amount and saved on the kitchen order (`tip`).
- **Coupons**: set `COUPONS` in `.env`, e.g. `COUPONS=WELCOME10:percent:10,FIVEOFF:amount:5:20` (`CODE:percent|amount:value[:minimum order $]`). Codes are not case-sensitive. Restart the server after changing them. The guest page checks a code with `POST /validate-coupon`, then the server re-checks it when payment is created.
- The server recalculates the total itself and refuses to charge if it differs from what the page showed (HTTP 409).
- Limits: coupons have no expiry dates or one-use limits yet, and the POS does not use these codes (it has its own manager-approved discounts). Coupons need the server to be reachable, since the page has no way to check a code without it.

## Cancelling orders and editing the menu (kitchen screen)

**Cancel an order:** every Placed / Preparing / Ready card has a **Cancel** button. Pick a reason (customer asked, out of stock, mistake, other) and an optional note. The card turns red and moves to the last column, and the guest's order tracker says the order was cancelled. Cancelling does **not** refund money: for orders paid online the dialog reminds you to refund in your Stripe or PayPal dashboard, and for POS tickets it reminds you to void the items in the POS.

**Edit the menu:** open the kitchen screen with the **staff Live Sync link** (the one with `&key=...`) and tap the menu icon in the header. You can add a dish (name, optional Spanish name, category, price, optional description, sugar/spice choices), edit one, or delete one (tap Delete twice). Changes appear on guest pages within about a minute (sooner when a guest opens checkout), are used by card/PayPal payments and by the POS, and are saved in `data/menu.json` (`MENU_DATA_FILE` to move it).
- Needs Live Sync (`SYNC_VENUES`). One menu per server: the staff key of `POS_SYNC_VENUE` (or the first venue) is the one that works.
- Dishes that came with the page keep their photos and videos. New dishes show an icon instead; to add photos or videos, add `thumb` / `videoSrc` to the dish in `public/venues/<venue>.js`.
- Option groups (choices like sauce or flavour) are kept when you edit a dish here; they are changed in the venue file (see *Venues* above).
- Deleting a dish removes it from guests' carts with a notice. Past orders keep the dish name.
- Names and descriptions cannot contain `<` or `>`.
- The first time the server starts it uses the venue file's menu; after that `DATA_DIR/menu.json` is the menu. Changing the venue file afterwards no longer changes anything live until you delete `menu.json`: edit prices from the kitchen screen.

## Guest home page (home.html)

A phone-friendly front page for each café: logo, photo, and five buttons — **Menu**, **Special Promotions**, **Events**, **Celebrations**, **Signup** — plus social links and an English / Spanish switch.
Open it as `home.html?venue=soreal` (or on a `soreal.` address). Everything about it is set in the venue file under `"home"` and `"api"`:
- `api`: the café's server address (`https://api-soreal…`). The home page and its **Menu** button use it, so guests' phones reach the right server without any setup.
- `home.logo`, `home.hero`: pictures in `public/venues/<venue>/` (replace `logo.png` / `hero.jpg` with your originals, same names).
- `home.socials`: full `https://` addresses for Instagram, Facebook, TikTok (empty ones are hidden). `home.celebrationsIntro`, `home.signupIntro`: the short texts.

What each button does:
- **Menu** opens the ordering page (kiosk.html) for that café.
- **Special Promotions** lists the live promotions staff manage on the kitchen screen (📣, needs `PROMOS=on`).
- **Events** lists upcoming events; guests can add one to their calendar. Staff add them on the kitchen screen → 🎉 **Guests** → Events.
- **Celebrations** sends a request (occasion, date, time, party size, contact, notes). It appears on the kitchen screen → 🎉 **Guests** with a red count; staff mark it Contacted / Confirmed / Declined. `COMMUNITY_NOTIFY_SMS=+1…` also texts you for each new request (needs Twilio).
- **Signup** adds the guest to the news / offers list (name, email and/or phone, optional birthday, with their consent). If Rewards are on (`LOYALTY=on`) they can join Rewards at the same time. Kitchen → 🎉 **Guests** → Sign-ups shows the count and downloads a CSV for your email / text tool; delete anyone who asks to unsubscribe.

Data: `DATA_DIR/community.json` (back it up; it holds guests' contact details). Turn it all off with `COMMUNITY=off`. Guest forms are rate limited per address.

## Kiosk, QR and online orders in the POS

Every order now shows up in the POS (when the POS is on, `POS_MANAGER_PIN`), so the POS reports cover all sales:

- **Pay-at-the-counter kiosk / QR orders** become an **open tab** (marked **Kiosk**) the moment they reach the kitchen. The cashier can take payment in the POS as usual, or staff tap **Cash / Card** on the kitchen ticket — both pay that same tab, and both the POS and every kitchen screen show it as paid (`POS #<tab>`). Kitchen **Undo** reopens the tab; cancelling the ticket on the kitchen screen voids an unpaid tab. A tab paid in the POS is refunded in the POS, not undone from the kitchen.
- **Orders paid online** (card / Apple Pay / Google Pay through Stripe, PayPal, or a gift card) become a **closed tab** (marked **Online**) once the payment is confirmed — by the guest's page, or by the server checking Stripe every few minutes if the page never came back. Abandoned payments never become tabs.
- The server prices every tab itself from the menu (option choices, a valid coupon, rewards, the delivery fee for the ZIP); figures written on tickets are not trusted. A gift card part-payment only counts if the card's own history shows it for that order.
- **Reports:** online payments are listed separately (**Online orders**: card / PayPal / gift card) and are **not** in *Cash expected in drawer*. Cash and Card lines are in-person only. The transaction list and CSVs have a Channel column (pos, kitchen, online).
- **Refunds:** an online card payment can be refunded from the POS (it goes back through Stripe). PayPal payments are refunded in your PayPal dashboard. "Card" taken on the kitchen screen means your own terminal: the POS records the refund, you give the money back on that terminal.
- Orders placed before this update are not added afterwards. Without the POS turned on, nothing changes: tickets are marked paid on the kitchen screens only ("not in POS").

## Gift cards

Off until you set `GIFTCARDS=on` in `.env` (then restart). Cards are saved in `data/giftcards.json` (change with `GIFTCARD_DATA_FILE`). **Back that file up**: it is the money you owe guests. Run only one server process (pm2 fork mode, as above), because the file is the database.

**What guests can do (kiosk.html)**
- At checkout, type a gift card code. The card pays as much of the order as it can. If it covers everything, the button becomes *Pay with gift card*. If not, the guest pays the rest by card (Stripe) or at the counter.
- Header button *Gift cards*: buy a card ($5 to $500 by default, paid by card through Stripe) and get the code on screen, or check a balance.
- A gift card cannot be combined with PayPal. The PayPal button is hidden once a card is applied.

**What staff can do (pos.html, header button *Gift cards*)**
- Sell a card at the counter: choose *Cash* (counted in the drawer total on the report) or *Card on another terminal*.
- Take a gift card as a payment method on any tab, including partial payments and refunds (a refund goes back onto the same card).
- Managers can look up a card's history, adjust the balance (with a reason), void or reactivate it. The daily report shows gift card payments and gift cards sold for cash.

**How it stays correct**
- Balances change only on the server, in whole cents. Every change is a line in the card's history.
- When a guest pays the rest by card, the gift card money is held when the card payment starts, kept when it succeeds, and given back automatically (after about 30 minutes) if the payment never finishes.
- Codes are 16 random characters. Guessing is rate-limited, and the POS locks out repeated wrong codes like wrong PINs.

**Limits you should know about**
- Cancelling an order in the kitchen does not put gift card money back. The ticket warns staff, and a manager adds it back in the POS (*Gift cards*, look up the card, *Adjust*).
- A card sold at the counter for *Card on another terminal* is recorded but cannot be verified by this system.
- Online purchases and the partial-payment hold were tested against a simulated Stripe, not a live account. Try them once with a Stripe test key (`sk_test_...`) and a test card before going live.
- There is no email or text delivery of purchased cards: the buyer sees the code on screen and shares it. If the buyer's connection drops right after paying, the page shows the card the next time they open *Gift cards* on the same device.
- Gift card balances are not covered by Stripe refunds. Refunding the original card payment for a gift card sold online is done in the Stripe dashboard and does not void the card, so void it in the POS as well.
- Many places treat gift cards as regulated (expiry, unclaimed-property and sales-tax rules). Check the rules for your area.

## Loyalty rewards

Off until you set `LOYALTY=on` in `.env` (then restart). Members are saved in `data/loyalty.json` (change with `LOYALTY_DATA_FILE`). **Back that file up** and run only one server process, like gift cards.

- A member is a phone number, a name and a 4-digit PIN the guest picks. Guests join on the menu page ("Rewards"), or staff add them in the POS (Rewards button, manager).
- **Earning:** `LOYALTY_POINTS_PER_DOLLAR` points (default 1) for every dollar of food paid, after coupon and reward, before tax and tip. Earned on online card payments, gift card payments, and every sale rung up in the POS when the customer's phone is attached.
- **Spending:** every `LOYALTY_REWARD_POINTS` points (default 100) take `LOYALTY_REWARD_CENTS` (default 500, i.e. $5.00) off the food. At least $1.00 of food is always charged. Online use needs the PIN; in the POS the customer enters the PIN or a manager approves.
- Order of discounts: coupon, then rewards, then tax. The tip is never taxed.
- **Online limits:** rewards work with card or gift card payments only (not PayPal, not "pay at the counter", not demo mode). Points are held when the card payment starts and given back by the sweeper if it never completes (same timing as gift card holds).
- **Refunds and voids:** removing a reward or voiding a tab returns the points; a refund takes back the points that sale earned (never below zero).
- 5 wrong PINs lock an account for 10 minutes. Managers can reset a PIN, adjust points (with a reason) and see each member's history in the POS.
- Limits to know: single-process JSON file; no expiry of points; PINs are 4 digits, so rely on the lockout and rate limit, not secrecy of the PIN alone. Stripe flows have only been tested against a mock.

## QR table ordering and kiosk mode

Both are just addresses of the menu page, so nothing to switch on in `.env`.

**Table QR codes.** Open `qr.html` on a computer, type the public address of your menu (for example `https://menu.yourcafe.com/kiosk.html`) and the number of tables, then print. Each code opens `kiosk.html?table=N`: the order is dine-in and the table is remembered, so the guest is **never asked for a table or an order type** (checkout and the call-for-service box skip those questions), and an "Ordering for Table N" banner shows (English/Spanish). The guest's own table stays selectable even if staff marked it occupied. Kitchen tickets show a 📱 QR badge. Tables 1 to 99 work whatever the kitchen's table count is. The page warns if the address is `localhost` or a private address, because guests' phones cannot reach those.

**Kiosk.** Open `kiosk.html?kiosk=1` on the self-service screen. Big touch targets; no order tracking, waitlist or delivery; **Rewards** and **Gift cards** buttons are shown when those modules are on (a gift card can be bought only if Stripe is set up; balance check and paying with a code always work); the call-for-service button stays; only a first name is required (last name and phone optional); Takeout is the default, Dine In still asks for a table. Payment is whatever the menu already offers (card, or pay at the counter). After 90 seconds idle with something in the cart it asks "Still there?" and clears itself after 15 more seconds; after an order it shows the number and starts a new order after 20 seconds. Kitchen tickets show a 🖥 Kiosk badge.

Setting up the kiosk device (a tablet or touchscreen PC): run its browser in kiosk mode, for example `chrome --kiosk "https://menu.yourcafe.com/kiosk.html?kiosk=1"`, or use the tablet's guided-access / single-app mode. The page asks for full screen on the first tap, but a web page cannot lock down a device by itself; the browser or device setting is what stops a guest leaving the page. There is no in-page exit; staff close the browser or use the device's own exit.

Limits: the table number in a QR address is not secret or signed, so anyone can type another table's number. Kiosk orders reach the kitchen the same way phone orders do (Live Sync or the same browser); card payment is the mock-tested Stripe flow.

## Invoices

Off until you set `INVOICES=on` in `.env` (then restart). They live in the POS database next to tabs, under the **Invoices** button in the POS (any signed-in staff member; managers can void, delete drafts and remove payments).

- **Flow:** create a draft (customer, lines typed in or picked from the menu, discount, tax-exempt switch, dates, notes) → **issue** it → record payments → it turns **Paid** when they reach the total. A draft has no number and can be edited or deleted. Issuing gives it the next number (`INV-2026-0001`, a separate count for each year), fixes the totals, and locks it. After that only payments and voiding are possible, so a customer's copy always matches your books. To correct an issued invoice, void it and make a new one.
- **Payments** are typed in by staff (cash, card taken on another terminal, check, bank transfer, other) with an optional reference. Overpayments are refused. A manager can remove a mistaken payment with a reason. An invoice with payments cannot be voided until they are removed (refund the customer first).
- **Tax:** the POS tax rate, on the taxable lines after the discount. Lines can be marked non-taxable (for example delivery) and a whole invoice can be tax exempt. "Overdue" means open and past its due date.
- **Print / PDF:** the Print button opens the browser's print dialog; choose "Save as PDF" to get a file. The page is in the language the POS is set to. **Email** opens your email app with a message ready; attach the PDF yourself, because the server does not send email.
- **Reports:** the daily report gets an Invoices block (issued, received, still owed, overdue), and cash received on invoices is included in "cash expected in the drawer".
- **Settings** (all optional): `INVOICE_BUSINESS_NAME` (default: the POS venue name), `INVOICE_BUSINESS_ADDRESS` (use `\n` for new lines), `INVOICE_BUSINESS_PHONE`, `INVOICE_BUSINESS_EMAIL`, `INVOICE_BUSINESS_TAX_ID`, `INVOICE_PREFIX` (default INV), `INVOICE_TERMS_DAYS` (default 15), `INVOICE_PAYMENT_INSTRUCTIONS`, `INVOICE_FOOTER`.
- **Limits to know:** no online payment link, no automatic emails or reminders, no credit notes (void and re-issue instead), one tax rate, US-style single currency (USD). Numbering has no gaps only as long as you do not delete rows from the database by hand. Invoices are saved in `data/pos.db`, so back that file up. Whether the layout meets your local invoicing rules (tax wording, required fields) is for you or your accountant to confirm.

## In-house delivery

Off by default. Set `DELIVERY=on` and the guest page's Delivery option gets a fee, an optional minimum, and a live status; staff get a driver screen.

**Fees and zones.** Zones are matched on the 5-digit ZIP code only (there is no address lookup or distance maths).
- `DELIVERY_ZONES=78701:300:1500,78702:500` means ZIP:fee-in-cents[:minimum-in-cents]. With zones set, the guest must enter a ZIP in a zone; anything else is refused.
- With no zones, `DELIVERY_FEE_CENTS` and `DELIVERY_MIN_CENTS` apply to every delivery.
- `DELIVERY_FREE_OVER_CENTS=5000` makes delivery free once the food (after coupons) reaches that amount. The minimum is checked on the same basis.
- `DELIVERY_FEE_TAXABLE=on` charges sales tax on the fee (default: no). `DELIVERY_ETA_MIN` sets the quoted time (default 45).
- The server works out the fee itself and refuses a page total that does not match (same rule as tax and coupons). Tips are never taxed.

**Driver screen.** Open `driver.html`. A manager adds drivers in POS > Staff (role "Driver", own 4-8 digit PIN, which cannot match any other PIN). Drivers see ready and in-progress delivery orders, tap **Pick up** (only once the kitchen marks it ready), then **Delivered**, or **Give back** to return it. Each order has Call and Map buttons. Drivers can use nothing else in the POS.

**Guest status.** The order tracker shows Placed, Preparing, Ready for driver, On the way (with the driver's first name) and Delivered. The kitchen ticket shows the address, ZIP and status.

**Limits, plainly:**
- Needs Live Sync and the POS (the driver endpoints return `delivery_needs_sync` otherwise).
- ZIP zones only; no maps, routing, distance pricing or live driver location.
- Online payment only for delivery; there is no cash on delivery.
- The kitchen order is built by the guest's browser, so a tampered page could mark a delivery order as pickup and skip the fee. The payment amount is still checked against the cart, but treat delivery as honour-system for fraud-minded guests, as with table and kiosk orders.
- If the kitchen and a driver update the same order at the very same moment, one write can overwrite the other; the next tap fixes it.
- Before this update the kitchen ticket did not show the delivery address; it now does.

## Inventory

Off by default. Set `INVENTORY=on` (it needs the POS, because the manager screen lives there). A manager sees a **Stock** button in the POS.

**Two ways to count, which you can mix**
- **Item counts**: open Stock > Items > Edit, tick "Count this item" and type how many you have. Each sale takes one off.
- **Ingredients and recipes**: add ingredients (Stock > Ingredients) in small whole units such as grams, millilitres or "each". In an item's editor, list how much of each ingredient one portion uses. Each sale takes that off, and the item's "left" is whichever ingredient runs out first.
- An item is **sold out** when its count is 0 or any recipe ingredient can no longer make one. Set a low-stock level and it shows "Only N left" before that.

**What happens when something is sold out**
- The guest page greys it out with a "Sold out" badge, disables the + button, and removes it from a cart that already holds it. "Only N left" shows on low items. The page checks every 30 seconds.
- Online payments (Stripe, PayPal, gift-card orders) are refused by the server with a clear message, so a stale page cannot oversell.
- On the POS, a sold-out tile is dimmed and the cashier is asked "Add it anyway?" (the override). The kitchen screen shows a strip of sold-out and low items.

**Where stock comes off**
- POS tab items: when added; put back when the item (or the whole tab) is voided, or the quantity is lowered.
- Guest orders: when the order reaches the server through Live Sync, once per order; put back if the kitchen cancels it.

**Managing stock**: receive deliveries, record waste (reason required), correct counts (reason required). Every change goes in the History tab. The Report tab shows on-hand, used, received, waste and corrections for a date range, and downloads as CSV.

**Limits, plainly**
- Guest orders only reach the server with Live Sync on. Without it, guest orders are checked at payment but never counted, so use the POS or turn Live Sync on.
- Pay-at-the-counter guest orders are not checked at order time, only counted afterwards. Stock can go below zero (it shows as 0 left, and the Stock screen shows the real figure); correct it with a count.
- The guest order's item list comes from the guest's browser, the same trust limit as the rest of the kitchen order.
- A refund after payment does not restock; record it as a correction.
- Ingredient amounts are whole numbers. Use grams or millilitres rather than "0.25 litres".
- Counts are per server. If you run several venues, each has its own stock.

## Table reservations

Off unless `RESERVATIONS=on`. Guests book from the menu page (a **Reserve** button appears); staff see and manage bookings in the kitchen screen (📅 button, needs Live Sync with the staff key).

**How it works**
- Each booking holds the smallest free table that fits the party for `RESERVATIONS_DURATION_MIN` (default 90). Tables, opening hours per weekday, closed dates and deposit rules are edited in the kitchen panel (Tables and hours); the env vars below only seed the first run (saved to `data/reservations.json`).
- Guests get a 6-character code. Looking up, changing or cancelling needs the code plus the last 4 digits of the phone.
- Deposit (optional): `RESERVATIONS_DEPOSIT_PER_GUEST_CENTS` for parties of `RESERVATIONS_DEPOSIT_MIN_PARTY` or more. The guest pays through Stripe Checkout; the table is held `RESERVATIONS_PENDING_MIN` minutes while unpaid. Cancelling before `RESERVATIONS_CANCEL_CUTOFF_HOURS` (default 24) refunds automatically; a late cancel or no-show keeps it; staff can refund by hand. Set `PUBLIC_MENU_URL` to the public address of kiosk.html so Stripe can send the guest back.
- Text messages (confirmation, reminder `RESERVATIONS_REMINDER_HOURS` before, cancel) go out only when `RESERVATIONS_SMS=on`, Twilio is configured and the guest ticked the opt-in box.
- Waitlist link: **Seat** marks the matching "Table N" as occupied on the kitchen tables board, and the panel shows a **Free right now** list (with how long each table stays free) for walk-ins and the waitlist. It does not convert waitlist entries into bookings automatically.

**Limits**
- One table per booking (no combining tables). Hours cannot run past midnight.
- Bookings are kept in a JSON file, so a single server only.
- The deposit is not applied to the bill automatically. A guest change on a booking with a deposit cannot change party size.
- Tested with a mocked Stripe and fake SMS; do one real test booking with a Stripe test key before going live.

## Sales history (daily, monthly, yearly)

In the POS, **Reports** (managers only) now has five views: Summary (one day, as before), **Daily**, **Monthly**, **Yearly** and **Transactions**.
- Daily/Monthly/Yearly show, per period: paid tabs, sales, tips, refunds, net and average tab, with a total row. Download CSV gives the full breakdown (subtotal, discounts, tax, cash, card, gift card, voids).
- Transactions lists every successful payment in a date range (with refunds shown) and exports a CSV for your bookkeeper.
- Days and months follow the café time zone: `REPORTS_TZ`, or `RESERVATIONS_TZ`, default America/New_York. Set it so a late-night sale lands on the right day.
- API for your own tools (manager login): `GET /pos/reports/history?period=day|month|year&from=YYYY-MM-DD&to=YYYY-MM-DD` and `GET /pos/reports/transactions?from=&to=[&format=csv]`.

Limits: this covers what goes through the POS (counter, tabs, POS card/cash/gift payments). Online guest orders paid with Stripe on the menu page are in Stripe and the kitchen screen, not in the POS database, so they are not in these totals. Refunds count on the day they were made, not the day of the sale. Daily view is limited to 400 days; use months or years for longer.

## Employee management

Off unless `EMPLOYEES=on` (needs the POS). Everyone signs in with the PIN they already use.

**At the POS**
- **Clock** button (everyone): clock in/out and start or end a break. Shows hours today and this week and the person's upcoming shifts.
- **Employees** button (managers), four tabs:
  - **Team**: job title, phone, email, hire date, hourly pay, notes, and per-person permissions.
  - **Timesheet**: hours per person and day, regular vs overtime, labor cost, add/edit/delete entries (every change is logged), CSV for entries and a CSV summary for payroll.
  - **Schedule**: a weekly grid. Shifts start as drafts and staff only see them after you press **Publish week**. **Copy last week** repeats the previous week. Weekly hours over the overtime limit show in red.
  - **Performance**: per person, tabs, sales, average tab, tips, discounts, voids, refunds, hours and sales per hour. CSV available.

**Permissions.** A cashier can be allowed to do these without a manager PIN: give discounts, void sent items and tabs, refund payments, close a $0 tab, view reports. Managers always can. The audit log records who did it (the cashier's own id as approver). Everything else still needs a manager.

**Staff phone page** (`staff.html`, same address as the POS): PIN sign-in, today's and this week's hours, upcoming published shifts, and the last 14 days of hours. Pay rates are never shown there. Clocking in from the phone is **off** by default (`EMPLOYEE_PHONE_CLOCK=on` to allow it).

Settings in `.env`: `EMPLOYEES`, `EMPLOYEE_PHONE_CLOCK`, `EMPLOYEE_OVERTIME_HOURS` (40), `EMPLOYEE_OVERTIME_MULT` (1.5), `EMPLOYEE_MAX_SHIFT_HOURS` (16). The time zone is `REPORTS_TZ` (then `RESERVATIONS_TZ`).

**Limits**
- Phone clock-ins cannot be tied to the café's location. The entry records where it came from (POS or phone), but a phone cannot be proven to be in the building. Leave the phone clock off if that matters.
- If someone forgets to clock out, the entry is flagged and stops counting after the maximum shift length until a manager fixes it.
- Overtime is hours over the weekly limit counted inside the dates you choose. Pick whole weeks (Monday to Sunday) for payroll. There is no daily overtime, no state-specific break rules, no tip pooling and no payroll or tax calculation. Labor cost is hours times the hourly rate.
- Sales are credited to whoever opened the tab, and tips to whoever took the payment.
- Shifts cannot run past midnight (split them into two days). There is no shift swap or time-off request flow, and staff are not texted when a schedule is published.
- Delivery drivers are separate from employees and do not use the time clock.

## Analytics

Off unless `ANALYTICS=on` (needs the POS). A manager-only **Analytics** screen in the POS (also for cashiers a manager has allowed to view reports), with a date range and CSV download on every view.

- **Items**: best sellers by sales, sales by category, items often ordered together, and menu items that did not sell in the range. Item sales are before discounts and tax, so they will not match net sales exactly.
- **Busy times**: tabs or sales by weekday and hour (heatmap), the busiest hour and the best weekday, in the café time zone.
- **Customers**: share of tabs with a rewards member, new vs returning members, repeat rate, average tab for members vs others, top members (phone shown as last 4 digits), points earned and rewards used.
- **Online funnel**: guests who opened the menu, added an item, started checkout and placed an order, with conversion between steps and how many started checkout but did not order.

The first three come from paid POS tabs. The funnel comes from small anonymous counters the guest menu page sends (a random per-session id and the step name; no names, phones or cart contents are stored). Days and hours follow `REPORTS_TZ` (then `RESERVATIONS_TZ`, default America/New_York).

**Limits**
- POS data only. Guest orders paid online with Stripe are not in the items, times or customers numbers; they appear only as funnel counts.
- Customers means members attached to a tab. Walk-ins without a member cannot be recognised as repeat customers.
- Funnel numbers are a guide: they are sent by the browser, so visitors who block scripts or storage are not counted, and "placed an order" is the page reaching its confirmation step. Unique sessions are counted per day.
- Item names and categories come from the menu as it is now; items you delete later show as "Other".
- Busy-time and item reports are computed when you open them, which is fast for a café but slows down over very long ranges (limited to 400 days).

## Voice ordering and kiosk service calls

The guest page (`kiosk.html`) has an **Order by voice** button on browsers that support speech recognition (Chrome, Edge and Safari do; Firefox does not, and then the button is hidden). A guest taps the microphone and says something like "two Yuzu Cold Brews and a Mexican Ice Cream". The page matches the words to menu items in English or Spanish, shows what it understood with +/- buttons, and adds it to the order when the guest taps **Add to order**. Saying "that's all" or "checkout" opens checkout. There is also a box to type the order. Nothing is added to the cart until the guest confirms, and payment is still tapped as usual.

- The speech-to-text is done by the browser's own speech service (Google in Chrome, Apple in Safari), so audio leaves the device to that service. This café's server never receives audio, and the panel says so. It needs a microphone, and on a real site it needs https.
- Items are added with their default options (sugar and spice levels); guests change them in the cart. Noisy rooms lower accuracy, which is why the screen always shows what was understood first.
- A dish is recognised by its menu name (English or Spanish). A word that belongs to only one dish ("tacos", "yuzu") is enough on its own.

**Call for service exists only on the kiosk (`?kiosk=1`).** The button is hidden on every other page, including table-QR and online ordering. The guest picks a reason (assistance, water, and so on) and staff see the call on the kitchen screen labelled with the kiosk's name. Set the name per screen with `&station=`, for example `kiosk.html?kiosk=1&station=Kiosk 2` (letters, numbers, spaces, dot, dash, underscore; up to 20 characters; default "Kiosk"). Kiosk service calls need Live Sync, like service calls from tables.

**File name.** The guest page is now `kiosk.html`. Links in `kitchen.html` and the QR page's default address were updated to match. If you printed QR codes or set `PUBLIC_MENU_URL` (reservation deposits) with the old file name, update them.

## Promotions and advertising strip

Off unless `PROMOS=on`. A strip along the bottom of the guest page and kiosk shows short promotions (for example "Happy Hour, 2-for-1 iced drinks, 3 to 5 pm"). When there are more than fit on the screen they **scroll sideways** in a loop; touching or hovering pauses the scroll. With only a few, they sit still in the middle. Guests whose device is set to reduce motion get a strip they can swipe instead.

**Managing them (kitchen screen).** With the staff Live Sync link, a 📣 button appears in the header. Each promotion has a title and a line of text in English and Spanish (Spanish falls back to English), an optional emoji badge, an optional picture (a file name on your site such as `happy.jpg`, or an `https://` address), and optional start and end dates. You can show or hide, edit, reorder (↑ ↓) and delete (tap twice). Status shows Live, Scheduled, Ended or Hidden. Up to 30 promotions. Dates follow the café time zone: `PROMOS_TZ`, then `REPORTS_TZ`, then `RESERVATIONS_TZ`, default America/New_York.

**Settings:** `PROMOS=on`; `PROMOS_KIOSK_ONLY=on` shows the strip only on the kiosk screen (`?kiosk=1`); `PROMOS_DATA_FILE` moves the saved list (default `data/promos.json`, include it in your backups).

**Guest side.** The page loads the live list when it opens and again every 5 minutes, so a new promotion or an expired one appears without a reload on a screen left running. The cart bar and assistant button move up so nothing is covered. A picture that fails to load is dropped without leaving a broken icon.

**API:** `GET /promos` (public, live items only); staff routes with the `x-sync-key` header: `GET /promos/all`, `POST /promos/items`, `PATCH /promos/items/:id` (also `{"move":"up"|"down"}`), `DELETE /promos/items/:id`. `/health` shows `promosConfigured`.

**Limits.** Text and pictures only: no video, no clicking through to an item or link, and no per-time-of-day schedule (dates only). Titles and text cannot contain `<` or `>`. Needs Live Sync, because the staff key is what lets the kitchen screen edit. This is for your own promotions; it does not pull ads from an ad network.

## Guest page and the kitchen screen

The guest page (`kiosk.html`) no longer has any link to `kitchen.html`, in any mode. Staff open the kitchen screen from its own address.

## Security note

The kitchen screen now escapes everything guests type (names, notes, phone numbers) before showing it. Earlier versions did not, which would have let a guest put script code on the kitchen screen when Live Sync was on. Update `kitchen.html` on every kitchen device.
