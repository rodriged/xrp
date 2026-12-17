# Venues update: Ideal + SoReal from one codebase

## What changed
- **New:** `public/venue.js` (picks the venue, keeps each venue's browser data apart, option helpers),
  `public/venues/ideal.js`, `public/venues/soreal.js` (each venue's name, colours, categories, menu, option groups),
  `server/env.soreal.example`.
- **Menus with choices:** items can have option groups (SoReal's Dessert Station steps, latte hot/iced + flavour,
  matcha/bubble tea flavours, holiday flavours, the coffee & pastry combo). Kiosk/QR and POS show them as steps,
  kitchen tickets and receipts list them, and the **server checks and prices every choice**.
- `kiosk.html`: menu, tabs, specials, colours and name come from the venue file; cart lines are per item + choices
  (two croffles with different toppings are two lines).
- `pos.html`, `kitchen.html`, `qr.html`, `driver.html`, `staff.html`: venue name/categories; choices shown;
  QR codes add `venue=` when the address doesn't already say which venue.
- `server/menu.js`, `server.js`, `pos.js`: venue file as the starting menu, option pricing, `VENUE`, `DATA_DIR`,
  `ENV_FILE`. The POS database gets two new columns (`mods`, `opts`) automatically on first start; existing data is kept.

## Ideal keeps working unchanged
No `.env` change is needed for Ideal: no `VENUE` means `ideal`, no `DATA_DIR` means `./data`, no `ENV_FILE`
means `.env`. Ideal's saved browser data stays where it is. Ideal's existing `data/menu.json` (if staff edited the menu) is still used.

## Turn on SoReal
1. Copy `server/env.soreal.example` to `server/.env.soreal`. Fill in SoReal's own Stripe/PayPal/Twilio keys,
   a staff key in `SYNC_VENUES=soreal:<key>`, `POS_MANAGER_PIN`, etc.
2. Start it: `cd server && ENV_FILE=.env.soreal node server.js` (or `npm run start:soreal`). It runs on port 3002 with data in `server/data-soreal/`.
3. Point a hostname at it, e.g. Cloudflare Tunnel `api-soreal.<domain>` → `localhost:3002`.
4. Pages: serve the same `public/` folder. Simplest: a `soreal.<domain>` Pages hostname (the venue is picked from
   the name). On the shared artplay address use `kiosk.html?venue=soreal&sync=https://api-soreal…&venue=soreal`
   and `kitchen.html?venue=soreal&sync=…&venue=soreal&key=<staff key>` once per device.
5. Print table QR codes from `qr.html?venue=soreal`.

## Before going live
- **Regular coffee price** (for the Coffee & Pastry Combo) isn't on the SoReal PDF. The combo is priced as
  $2.00 + the pastry (regular coffee at $3.00, minus $1). Change the combo's `"price"` in `public/venues/soreal.js` if your coffee isn't $3.
- **Tax rate** is still 8.75% (`TAX_RATE` in `server/server.js` and `public/kiosk.html`), shared by both venues.
- **Holiday flavours:** when the season ends, remove the Holiday items and the `"tag": "seasonal"` choices from
  `soreal.js`, then delete `server/data-soreal/menu.json` so the server reloads the file.
