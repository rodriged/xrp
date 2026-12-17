/* Shared menu data for the server (POS and payment pricing).
   The starting menu comes from the venue file the guest pages also use:
     public/venues/<VENUE>.js      (VENUE in .env, default ideal; VENUE_FILE to point elsewhere)
   That file is the ONE place a venue's menu, categories and option groups are written.
   The list below is only a fallback for a server deployed without the public folder. */
const SUGAR_LEVELS = ['100%', '70%', '50%', '30%', '0%'];
const SPICE_LEVELS = ['none', 'mild', 'medium', 'hot'];
const MENU = [
  {
    "id": 9,
    "cat": "desserts",
    "name": {
      "en": "Mexican Ice Cream",
      "es": "Helado Mexicano"
    },
    "price": 8.5,
    "sugar": false,
    "spice": false
  },
  {
    "id": 10,
    "cat": "food",
    "name": {
      "en": "Rasta Pasta with Chicken",
      "es": "Pasta Rasta con Pollo"
    },
    "price": 17,
    "sugar": false,
    "spice": true
  },
  {
    "id": 1,
    "cat": "drinks",
    "name": {
      "en": "Black Sesame Latte",
      "es": "Latte de Sésamo Negro"
    },
    "price": 6.5,
    "sugar": true,
    "spice": false
  },
  {
    "id": 2,
    "cat": "drinks",
    "name": {
      "en": "Yuzu Cold Brew",
      "es": "Café Frío de Yuzu"
    },
    "price": 7,
    "sugar": true,
    "spice": false
  },
  {
    "id": 3,
    "cat": "food",
    "name": {
      "en": "Crispy Tacos",
      "es": "Tacos Crujientes"
    },
    "price": 14,
    "sugar": false,
    "spice": false
  },
  {
    "id": 4,
    "cat": "brunch",
    "name": {
      "en": "Shakshuka Verde",
      "es": "Shakshuka Verde"
    },
    "price": 15.5,
    "sugar": false,
    "spice": true
  },
  {
    "id": 5,
    "cat": "food",
    "name": {
      "en": "Truffle Ricotta Toast",
      "es": "Tostada de Ricotta con Trufa"
    },
    "price": 9,
    "sugar": false,
    "spice": false
  },
  {
    "id": 6,
    "cat": "desserts",
    "name": {
      "en": "Burnt Basque Cheesecake",
      "es": "Tarta de Queso Vasca"
    },
    "price": 7.5,
    "sugar": false,
    "spice": false
  },
  {
    "id": 7,
    "cat": "food",
    "name": {
      "en": "Miso Roasted Salmon",
      "es": "Salmón Asado al Miso"
    },
    "price": 18,
    "sugar": false,
    "spice": true
  },
  {
    "id": 8,
    "cat": "food",
    "name": {
      "en": "Matcha Hojicha Split",
      "es": "Matcha y Hojicha"
    },
    "price": 9,
    "sugar": false,
    "spice": false
  }
];

const MENU_PRICES = Object.fromEntries(MENU.map(i => [i.id, i.price]));
const MENU_BY_ID = Object.fromEntries(MENU.map(i => [i.id, i]));

/* ── Live menu store ─────────────────────────────────────
   The list above is only the starting menu. Once init() has run, the menu is read from
   data/menu.json (set MENU_DATA_FILE to move it) and staff can add, change and delete
   items from the kitchen screen. MENU / MENU_PRICES / MENU_BY_ID are updated in place,
   so every module that imported them (payments, POS) always sees the current menu. */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const CATEGORIES = ['drinks', 'brunch', 'food', 'desserts'];     // replaced by the venue's categories in init()
const VENUE = { id: 'ideal', name: 'Ideal Café & Creamery', categories: [], hash: '' };
let dataFile = null, rev = 0, nextId = Math.max(...MENU.map(i => i.id)) + 1, j0hash = '';   // j0hash: venue menu version the saved file started from

/** Read public/venues/<id>.js (the same file the pages load). Returns null if it is not there. */
function readVenueFile(id, file) {
  const f = file || path.join(__dirname, '..', 'public', 'venues', id + '.js');
  let src; try { src = fs.readFileSync(f, 'utf8'); } catch (e) { return null; }
  const box = { window: {} };
  vm.runInNewContext(src, box, { filename: f, timeout: 1000 });
  const v = box.window.VENUE;
  if (!v || !Array.isArray(v.items)) throw new Error(`Venue file ${f} has no items.`);
  return { v: JSON.parse(JSON.stringify(v)), file: f };
}

class MenuError extends Error { constructor(msg, status = 400) { super(msg); this.status = status; } }

function rebuild() {
  Object.keys(MENU_PRICES).forEach(k => delete MENU_PRICES[k]);
  Object.keys(MENU_BY_ID).forEach(k => delete MENU_BY_ID[k]);
  MENU.forEach(i => { MENU_PRICES[i.id] = i.price; MENU_BY_ID[i.id] = i; });
}

function text(v, max, label, required) {
  const t = typeof v === 'string' ? v.trim() : '';
  if (required && !t) throw new MenuError(`${label} is required.`);
  if (t.length > max) throw new MenuError(`${label} is too long (max ${max} characters).`);
  if (/[<>]/.test(t)) throw new MenuError(`${label} cannot contain < or >.`);   // menu text is shown on guest pages
  return t;
}

// Validate and clean the editable fields. `base` supplies values for fields not in `input` (used for edits).
function clean(input, base) {
  const b = base || {};
  const src = input || {};
  const name = src.name !== undefined ? src.name : b.name || {};
  const desc = src.desc !== undefined ? src.desc : b.desc || {};
  const en = text(name.en, 60, 'English name', true);
  const price = src.price !== undefined ? Number(src.price) : b.price;
  if (!Number.isFinite(price) || price <= 0 || price > 500) throw new MenuError('Price must be more than $0 and at most $500.');
  const cat = src.cat !== undefined ? src.cat : b.cat;
  if (!CATEGORIES.includes(cat)) throw new MenuError('Pick a category: ' + CATEGORIES.join(', ') + '.');
  const out = {
    id: b.id,
    cat,
    name: { en, es: text(name.es, 60, 'Spanish name') || en },
    price: Math.round(price * 100) / 100,
    sugar: src.sugar !== undefined ? !!src.sugar : !!b.sugar,
    spice: src.spice !== undefined ? !!src.spice : !!b.spice,
  };
  const groups = cleanGroups(src.groups !== undefined ? src.groups : b.groups);   // edits that leave groups out keep them
  if (groups.length) out.groups = groups;
  const dEn = text(desc.en, 200, 'English description'), dEs = text(desc.es, 200, 'Spanish description');
  if (dEn || dEs) out.desc = { en: dEn || dEs, es: dEs || dEn };
  return out;
}

/* ── Option groups ──────────────────────────────────
   item.groups = [{ id, name:{en,es}, type:'single'|'multi', required, max?, choices:[{ id, name:{en,es}, price, tag?, section? }] }]
   Format notes are at the top of public/venue.js. */
const GID = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
function cleanGroups(list) {
  if (list === undefined || list === null) return [];
  if (!Array.isArray(list) || list.length > 12) throw new MenuError('Option groups must be a list (at most 12).');
  const seen = new Set();
  return list.map(g => {
    if (!g || !GID.test(g.id || '') || seen.has(g.id)) throw new MenuError('Each option group needs a unique id (letters, numbers, - or _).');
    seen.add(g.id);
    const gname = g.name || {};
    const gEn = text(typeof gname === 'string' ? gname : gname.en, 60, 'Option group name', true);
    if (!Array.isArray(g.choices) || !g.choices.length || g.choices.length > 40) throw new MenuError(`Group "${gEn}" needs 1 to 40 choices.`);
    const cseen = new Set();
    const choices = g.choices.map(c => {
      if (!c || !GID.test(c.id || '') || cseen.has(c.id)) throw new MenuError(`Choices in "${gEn}" need unique ids.`);
      cseen.add(c.id);
      const n = c.name || {}, en = text(typeof n === 'string' ? n : n.en, 60, 'Choice name', true);
      const price = c.price === undefined ? 0 : Number(c.price);
      if (!Number.isFinite(price) || price < -100 || price > 100) throw new MenuError(`Price for "${en}" must be between -$100 and $100.`);
      const o = { id: c.id, name: { en, es: text(typeof n === 'string' ? '' : n.es, 60, 'Spanish choice name') || en }, price: Math.round(price * 100) / 100 };
      if (c.tag) o.tag = text(c.tag, 20, 'Choice tag');
      if (c.section) { const se = c.section; const sen = text(typeof se === 'string' ? se : se.en, 40, 'Section name'); if (sen) o.section = { en: sen, es: text(typeof se === 'string' ? '' : se.es, 40, 'Section name') || sen }; }
      return o;
    });
    const type = g.type === 'multi' ? 'multi' : 'single';
    const out = { id: g.id, name: { en: gEn, es: text(typeof gname === 'string' ? '' : gname.es, 60, 'Spanish group name') || gEn }, type, required: !!g.required, choices };
    if (type === 'multi' && g.max !== undefined) { const m = Number(g.max); if (!Number.isInteger(m) || m < 1 || m > 40) throw new MenuError(`Max picks for "${gEn}" must be 1 to 40.`); out.max = m; }
    return out;
  });
}

/** Check the guest's choices for one item and price them. Throws MenuError when they don't fit the item.
    Returns { extraCents, opts (cleaned), mods (English lines for the kitchen/receipt) }. */
function priceOptions(item, opts) {
  const groups = item.groups || [];
  if (opts !== undefined && opts !== null && (typeof opts !== 'object' || Array.isArray(opts))) throw new MenuError('Bad options.');
  const given = opts || {};
  Object.keys(given).forEach(k => { if (!groups.some(g => g.id === k)) throw new MenuError(`"${item.name.en}" has no option "${k}".`); });
  let extraCents = 0; const clean = {}, mods = [];
  groups.forEach(g => {
    const v = given[g.id];
    const ids = v === undefined || v === null || v === '' ? [] : [].concat(v);
    if (g.type === 'single' && ids.length > 1) throw new MenuError(`Pick one ${g.name.en} for ${item.name.en}.`);
    if (g.required && !ids.length) throw new MenuError(`Choose ${g.name.en} for ${item.name.en}.`);
    if (g.max && ids.length > g.max) throw new MenuError(`At most ${g.max} ${g.name.en} for ${item.name.en}.`);
    if (new Set(ids).size !== ids.length) throw new MenuError(`${g.name.en} is listed twice for ${item.name.en}.`);
    const chosen = ids.map(id => { const c = g.choices.find(x => x.id === id); if (!c) throw new MenuError(`"${id}" is not a ${g.name.en} choice on ${item.name.en}.`); return c; });
    if (!chosen.length) return;
    chosen.forEach(c => { extraCents += Math.round(c.price * 100); });
    clean[g.id] = g.type === 'multi' ? ids.slice().sort() : ids[0];
    mods.push(`${g.name.en}: ${chosen.map(c => c.name.en + (c.price ? ` (${c.price > 0 ? '+' : '-'}$${Math.abs(c.price).toFixed(2)})` : '')).join(', ')}`);
  });
  return { extraCents, opts: clean, mods };
}

/** Price one line: base price + options, in cents. Throws MenuError (unknown item, bad options). */
function lineCents(id, opts) {
  const item = MENU_BY_ID[id];
  if (!item) throw new MenuError(`Unknown menu item id: ${id}`);
  const p = priceOptions(item, opts);
  const cents = Math.round(item.price * 100) + p.extraCents;
  if (cents <= 0) throw new MenuError(`${item.name.en} cannot cost $0 or less.`);
  return { cents, item, opts: p.opts, mods: p.mods };
}

function persist() {
  if (!dataFile) return;
  try {
    fs.mkdirSync(path.dirname(dataFile), { recursive: true });
    const tmp = dataFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ venue: VENUE.id, venueHash: j0hash || VENUE.hash, rev, nextId, items: MENU }));
    fs.renameSync(tmp, dataFile);
  } catch (e) { console.error('[Menu] could not save menu:', e.message); }
}

/** Load the saved menu (if there is one). Call once at startup; without it the menu is the built-in list and edits are not saved. */
function init(file, venueId, venueFile) {
  dataFile = file || path.join(__dirname, 'data', 'menu.json');
  // 1. The venue's starting menu and categories
  const want = (venueId || 'ideal').trim().toLowerCase();
  const found = readVenueFile(want, venueFile);
  if (found) {
    const v = found.v;
    VENUE.id = v.id || want; VENUE.name = (v.brand && v.brand.name) || VENUE.id; VENUE.file = found.file;
    VENUE.categories = (v.categories || []).map(c => ({ id: c.id, name: c.name }));
    VENUE.hash = require('crypto').createHash('sha1').update(JSON.stringify(v.items)).digest('hex').slice(0, 12);   // which version of the venue menu
    if (VENUE.categories.length) { CATEGORIES.length = 0; CATEGORIES.push(...VENUE.categories.map(c => c.id)); }
    const seed = [];
    v.items.forEach(it => { try { const c = clean(it, { id: Number(it.id) }); if (Number.isInteger(c.id) && c.id > 0) seed.push(c); } catch (e) { console.warn(`[Menu] ${found.file}: skipped item ${it && it.id} (${e.message})`); } });
    MENU.length = 0; MENU.push(...seed);
  } else if (want !== 'ideal') {
    throw new Error(`VENUE=${want} but its menu file was not found (expected public/venues/${want}.js, or set VENUE_FILE).`);
  } else VENUE.id = 'ideal';
  nextId = Math.max(0, ...MENU.map(i => i.id)) + 1;
  // 2. Staff edits saved for THIS venue (a menu saved by another venue is ignored, not mixed in)
  try {
    const j = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    if (j && (j.venue || 'ideal') !== VENUE.id) console.warn(`[Menu] ${dataFile} belongs to venue "${j.venue || 'ideal'}", not "${VENUE.id}" — using the ${VENUE.id} menu. Give each venue its own DATA_DIR.`);
    else if (j && Array.isArray(j.items)) {
      j0hash = j.venueHash || '';
      if (VENUE.hash && j.venueHash !== VENUE.hash)
        console.warn(`[Menu] The venue menu file (${VENUE.file || VENUE.id}) has changed since ${dataFile} was saved, and the saved menu is the one in use.\n` +
          `       To use the new venue menu, stop the server, delete or rename ${dataFile}, and start it again (price/name edits made on the kitchen screen since then are lost).`);
      const items = [];
      j.items.forEach(it => { try { const c = clean(it, { id: Number(it.id) }); if (Number.isInteger(c.id) && c.id > 0) items.push(c); } catch (e) { /* skip a damaged entry */ } });
      MENU.length = 0; MENU.push(...items);
      rev = Number(j.rev) || 0;
      nextId = Math.max(Number(j.nextId) || 0, ...MENU.map(i => i.id + 1), 1);   // nextId is saved as the NEXT id to hand out
    }
  } catch (e) { /* first run: keep the built-in menu */ }
  rebuild();
  return { venue: VENUE.id, items: MENU.length, file: dataFile };
}

function addItem(input) {
  const item = clean(input, { id: nextId });
  nextId++; MENU.push(item); rev++; rebuild(); persist();
  return item;
}
function updateItem(id, input) {
  const i = MENU.findIndex(x => x.id === id);
  if (i < 0) throw new MenuError('Menu item not found.', 404);
  const item = clean(input, MENU[i]);
  MENU[i] = item; rev++; rebuild(); persist();
  return item;
}
function removeItem(id) {
  const i = MENU.findIndex(x => x.id === id);
  if (i < 0) throw new MenuError('Menu item not found.', 404);
  const [gone] = MENU.splice(i, 1); rev++; rebuild(); persist();
  return gone;
}
const snapshot = () => ({ venue: VENUE.id, rev, items: MENU, sugarLevels: SUGAR_LEVELS, spiceLevels: SPICE_LEVELS, categories: CATEGORIES, categoryNames: VENUE.categories });

module.exports = { MENU, MENU_PRICES, MENU_BY_ID, SUGAR_LEVELS, SPICE_LEVELS, CATEGORIES, VENUE, MenuError, init, addItem, updateItem, removeItem, snapshot, lineCents, priceOptions };
