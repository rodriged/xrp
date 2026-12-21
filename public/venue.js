/* ══════════════════════════════════════════════════════
   Venue loader — one codebase, many cafés
   ──────────────────────────────────────────────────────
   Load this FIRST in <head> (before ideal-sync.js) on every page.
   It picks the venue, loads venues/<id>.js (menu, categories,
   option groups, branding) and keeps each venue's browser data apart.

   WHICH VENUE (first match wins):
     1. ?venue=soreal in the address (remembered on this device)
     2. the first part of the host name: soreal.example.com → soreal
     3. the venue last chosen on this device
     4. DEFAULT_VENUE below
   Only ids listed in VENUES count, so an unknown ?venue= is ignored.

   ADD A VENUE: copy venues/ideal.js to venues/<id>.js, edit it, add
   <id> to VENUES below, and set VENUE=<id> in the server's .env.

   OPTION GROUPS (on a menu item, "groups": [...]):
     { "id": "sauce", "name": {"en":"Sauce","es":"Salsa"},
       "type": "single" | "multi", "required": true, "max": 3,
       "choices": [ { "id": "nutella", "name": {"en":"Nutella"}, "price": 0,
                      "tag": "premium" | "seasonal", "section": {"en":"Soft Serve"} } ] }
     single + required → guest must pick exactly one
     multi             → any number up to "max" (no max = no limit)
     price             → added to the item price (dollars)
   The server checks and prices every choice itself (server/menu.js).

   OTHER VENUE SETTINGS
     "assistant": false   hides the menu assistant (the round ✨ button) on the ordering page.
                          One device can override it with ?assistant=on or ?assistant=off (remembered).
     "kitchenPin": false  lets the kitchen screen open without a staff PIN. By default it asks for one
                          (the same PINs as the POS) when Live Sync is on and the server has the POS on.
     item "icon"          shown when a dish has no photo: an emoji ("🧁") or a small picture
                          file ("venues/soreal/icons/danish.svg"). A photo goes in "thumb".
   ══════════════════════════════════════════════════════ */
(function () {
  'use strict';
  var VENUES = ['ideal', 'soreal'];
  var DEFAULT_VENUE = 'ideal';
  var CHOICE_KEY = 'venue_id';

  var ls = null;
  try { ls = window.localStorage; ls.getItem('x'); } catch (e) { ls = null; }
  var known = function (v) { return VENUES.indexOf(v) !== -1 ? v : null; };

  var id = window.XRP_STAGE || null;
  if (!id) try { id = known(new URLSearchParams(location.search).get('venue')); } catch (e) {}
  if (id && ls) try { ls.setItem(CHOICE_KEY, id); } catch (e) {}
  if (!id) id = known(String(location.hostname).split('.')[0].toLowerCase());
  if (!id && ls) try { id = known(ls.getItem(CHOICE_KEY)); } catch (e) {}
  if (!id) id = DEFAULT_VENUE;
  window.VENUE_ID = id;
  if (window.XRP_STAGE) window.addEventListener('DOMContentLoaded', function () {
    document.title = '[STAGING] ' + document.title;
    var note = document.createElement('div');
    note.textContent = 'XRP STAGING / PRUEBAS — ' + id + ' — Test data only / Solo datos de prueba';
    note.style.cssText = 'position:fixed;bottom:0;left:0;z-index:999999;background:#652500;color:white;font:12px sans-serif;padding:3px;pointer-events:none';
    document.body.appendChild(note);
  });

  /* Keep each venue's saved data apart when several venues share one web address.
     The pages store everything under keys starting soreal_ or ideal_. For every venue
     except 'ideal' (whose existing data stays where it is) those keys get a "<venue>__"
     prefix. Live Sync (ideal-sync.js) loads after this and sees the same plain names. */
  var guestStore = window.XRP_GUEST_STORE && location.pathname==='/kiosk.html';
  if (guestStore || (ls && id !== 'ideal')) {
    var P = Storage.prototype, g = P.getItem, s = P.setItem, r = P.removeItem;
    var map = function (k) { k = String(k); return /^(soreal_|ideal_)/.test(k) ? (guestStore ? window.XRP_GUEST_STORE : id) + '__' + k : k; };
    P.getItem = function (k) { return g.call(this, this === ls ? map(k) : k); };
    P.setItem = function (k, v) { return s.call(this, this === ls ? map(k) : k, v); };
    P.removeItem = function (k) { return r.call(this, this === ls ? map(k) : k); };
  }

  var me = document.currentScript && document.currentScript.src;
  var base = me ? me.replace(/[^/]*$/, '') : '';
  document.write('<script src="' + base + 'venues/' + id + '.js"><\/script>');

  /* ── helpers shared by the pages ─────────────────── */
  var txt = function (v, lang) { return typeof v === 'string' ? v : (v && (v[lang] || v.en)) || ''; };
  var groupsOf = function (item) { return (item && Array.isArray(item.groups)) ? item.groups : []; };
  var picks = function (opts, g) { var v = opts && opts[g.id]; return v === undefined || v === null || v === '' ? [] : [].concat(v); };

  window.VenueKit = {
    txt: txt,
    groupsOf: groupsOf,
    hasOptions: function (item) { return groupsOf(item).length > 0; },
    needsOptions: function (item) { return groupsOf(item).some(function (g) { return g.required; }); },
    /** Lowest price a guest can pay: base price plus the cheapest choice in every required group. */
    minPrice: function (item) {
      var c = Math.round(item.price * 100);
      groupsOf(item).forEach(function (g) { if (g.required && g.choices.length) c += Math.min.apply(null, g.choices.map(function (x) { return Math.round((Number(x.price) || 0) * 100); })); });
      return c / 100;
    },
    /** True when required choices change the price (the card then says "From $4.00"). */
    fromPrice: function (item) {
      return groupsOf(item).some(function (g) {
        if (!g.required || !g.choices.length) return false;
        var p = g.choices.map(function (x) { return Number(x.price) || 0; });
        return Math.max.apply(null, p) > Math.min.apply(null, p);
      });
    },
    /** Group ids that still need a choice (empty = ready to add). */
    missing: function (item, opts) {
      return groupsOf(item).filter(function (g) {
        var n = picks(opts, g).length;
        return (g.required && n === 0) || (g.max && n > g.max) || (g.type !== 'multi' && n > 1);
      }).map(function (g) { return g.id; });
    },
    /** Extra cents the chosen options add to one item. */
    extraCents: function (item, opts) {
      var c = 0;
      groupsOf(item).forEach(function (g) {
        picks(opts, g).forEach(function (pid) {
          var ch = g.choices.find(function (x) { return x.id === pid; });
          if (ch) c += Math.round((Number(ch.price) || 0) * 100);
        });
      });
      return c;
    },
    unitPrice: function (item, opts) { return (Math.round(item.price * 100) + this.extraCents(item, opts)) / 100; },
    /** ["Sauce: Nutella", "Add more: Whipped cream (+$0.75)"] — lang 'en' for kitchen tickets. */
    describe: function (item, opts, lang, noPrices) {
      var out = [];
      groupsOf(item).forEach(function (g) {
        var names = picks(opts, g).map(function (pid) {
          var ch = g.choices.find(function (x) { return x.id === pid; });
          if (!ch) return null;
          return txt(ch.name, lang) + (!noPrices && ch.price ? ' (+$' + Number(ch.price).toFixed(2) + ')' : '');
        }).filter(Boolean);
        if (names.length) out.push(txt(g.name, lang) + ': ' + names.join(', '));
      });
      return out;
    },
    /** Only the groups this item has, in group order, multi picks sorted. */
    clean: function (item, opts) {
      var o = {};
      groupsOf(item).forEach(function (g) {
        var p = picks(opts, g).filter(function (pid) { return g.choices.some(function (x) { return x.id === pid; }); });
        if (!p.length) return;
        o[g.id] = g.type === 'multi' ? p.slice().sort() : p[0];
      });
      return o;
    },
    /** Cart line key: same item + same choices = same line. */
    lineKey: function (item, opts) {
      var o = this.clean(item, opts), ks = Object.keys(o);
      // starts with "#" so the cart keeps the order things were added in (number-like keys would jump to the front)
      return '#' + item.id + (ks.length ? '~' + ks.map(function (k) { return k + '=' + [].concat(o[k]).join('+'); }).join(';') : '');
    },
    /** Apply the venue's colours and name to the page. Call once VENUE has loaded. noColors: name only (dark kitchen screen). */
    applyBrand: function (lang, noColors) {
      var V = window.VENUE; if (!V || !V.brand) return;
      var vars = noColors ? {} : (V.brand.cssVars || {});
      Object.keys(vars).forEach(function (k) { document.documentElement.style.setProperty(k, vars[k]); });
      document.querySelectorAll('[data-brand]').forEach(function (el) {
        var v = V.brand[el.getAttribute('data-brand')]; if (v) el.textContent = txt(v, lang || 'en');
      });
    }
  };
})();
