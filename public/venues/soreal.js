/* Venue: SoReal Café & Creamery. Data only (valid JSON after "window.VENUE ="): the server reads this same file.
   Items need a unique whole-number id. Option groups: see venue.js (top) for the format. */
window.VENUE = {
 "id": "soreal",
 "brand": {
  "name": "SoReal Café & Creamery",
  "short": "SoReal",
  "wordmark": "SoReal Café & Creamery",
  "title": {
   "en": "SoReal Café & Creamery — Menu",
   "es": "SoReal Café & Creamery — Menú"
  },
  "tagline": {
   "en": "Create your craving",
   "es": "Crea tu antojo"
  },
  "cssVars": {
   "--cream": "#FBF6EC",
   "--espresso": "#3B2418",
   "--gold": "#C8344A"
  },
  "allergenNotice": {
   "en": "Please inform our team of any food allergies. Items may contain or come into contact with milk, eggs, wheat, soy, peanuts and tree nuts. Ask our team about ingredients before ordering.",
   "es": "Informe a nuestro equipo sobre cualquier alergia alimentaria. Los productos pueden contener o estar en contacto con leche, huevo, trigo, soya, cacahuate y nueces. Pregunte por los ingredientes antes de ordenar."
  }
 },
 "categories": [
  {
   "id": "dessert",
   "name": {
    "en": "Dessert Station",
    "es": "Estación de Postres"
   },
   "icon": "🧇"
  },
  {
   "id": "signature",
   "name": {
    "en": "Signature Croffles",
    "es": "Croffles de la Casa"
   },
   "icon": "🧇"
  },
  {
   "id": "holiday",
   "name": {
    "en": "Holiday Flavors",
    "es": "Sabores Navideños"
   },
   "icon": "🎄",
   "panel": {
    "kicker": {
     "en": "Holiday Flavors",
     "es": "Sabores Navideños"
    },
    "title": {
     "en": "Seasonal Favorites",
     "es": "Favoritos de Temporada"
    },
    "sub": {
     "en": "Offered as ice cream, croffle or latte.",
     "es": "Disponibles como helado, croffle o latte."
    },
    "list": [
     {
      "icon": "🍫",
      "name": {
       "en": "Chocolate Hazelnut Biscotti",
       "es": "Biscotti de Chocolate y Avellana"
      }
     },
     {
      "icon": "🔥",
      "name": {
       "en": "Toasted Marshmallow",
       "es": "Malvavisco Tostado"
      }
     },
     {
      "icon": "🍰",
      "name": {
       "en": "Maple Coffee Cake",
       "es": "Pastel de Café con Maple"
      }
     },
     {
      "icon": "☕",
      "name": {
       "en": "Vanilla Bean Chai",
       "es": "Chai de Vainilla"
      }
     }
    ]
   }
  },
  {
   "id": "specials",
   "name": {
    "en": "Specials",
    "es": "Especiales"
   },
   "icon": "⭐",
   "panel": {
    "dark": true,
    "kicker": {
     "en": "Discount of the Month",
     "es": "Descuento del Mes"
    },
    "title": {
     "en": "Any pastry + regular coffee",
     "es": "Cualquier pan + café regular"
    },
    "highlight": {
     "en": "Save $1.00",
     "es": "Ahorra $1.00"
    }
   }
  },
  {
   "id": "cookies",
   "name": {
    "en": "Cookies",
    "es": "Galletas"
   },
   "icon": "🍪"
  },
  {
   "id": "drinks",
   "name": {
    "en": "Drinks",
    "es": "Bebidas"
   },
   "icon": "🧋"
  },
  {
   "id": "breakfast",
   "name": {
    "en": "Breakfast",
    "es": "Desayuno"
   },
   "icon": "🥑"
  },
  {
   "id": "bakery",
   "name": {
    "en": "Bakery",
    "es": "Panadería"
   },
   "icon": "🥐"
  }
 ],
 "specials": [],
 "tagLabels": {
  "en": {
   "holiday": "Holiday",
   "combo": "Combo"
  },
  "es": {
   "holiday": "Navidad",
   "combo": "Combo"
  }
 },
 "items": [
  {
   "id": 1,
   "cat": "dessert",
   "name": {
    "en": "Croffle",
    "es": "Croffle"
   },
   "desc": {
    "en": "Crispy, buttery croissant waffle",
    "es": "Wafle de croissant crujiente y mantequilloso"
   },
   "price": 9.99,
   "sugar": false,
   "spice": false,
   "tags": [],
   "groups": [
    {
     "id": "cream",
     "name": {
      "en": "Cream or Ice Cream",
      "es": "Crema o Helado"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "cf-cheesecake",
       "name": {
        "en": "Cheesecake Cream",
        "es": "Crema de Cheesecake"
       },
       "price": 0,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "cf-marshmallow",
       "name": {
        "en": "Marshmallow Cream",
        "es": "Crema de Malvavisco"
       },
       "price": 0,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "cf-vanilla",
       "name": {
        "en": "Vanilla Cream",
        "es": "Crema de Vainilla"
       },
       "price": 0,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "cf-oreo",
       "name": {
        "en": "Oreo Cream",
        "es": "Crema de Oreo"
       },
       "price": 0,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "cf-biscoff",
       "name": {
        "en": "Biscoff Cream",
        "es": "Crema de Biscoff"
       },
       "price": 1,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "cf-pistachio",
       "name": {
        "en": "Pistachio Cream",
        "es": "Crema de Pistache"
       },
       "price": 1,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "ss-vanilla",
       "name": {
        "en": "Vanilla Soft Serve",
        "es": "Helado suave de vainilla"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-chocolate",
       "name": {
        "en": "Chocolate Soft Serve",
        "es": "Helado suave de chocolate"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-coffee",
       "name": {
        "en": "Coffee Soft Serve",
        "es": "Helado suave de café"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-cookies-cream",
       "name": {
        "en": "Cookies & Cream Soft Serve",
        "es": "Helado suave de galletas con crema"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-matcha",
       "name": {
        "en": "Matcha Soft Serve",
        "es": "Helado suave de matcha"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-taro",
       "name": {
        "en": "Taro Soft Serve",
        "es": "Helado suave de taro"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-strawberry",
       "name": {
        "en": "Strawberry Soft Serve",
        "es": "Helado suave de fresa"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-cheesecake",
       "name": {
        "en": "Cheesecake Soft Serve",
        "es": "Helado suave de cheesecake"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "blueberry",
       "name": {
        "en": "Blueberry",
        "es": "Arándano"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "moose-tracks",
       "name": {
        "en": "Moose Tracks",
        "es": "Moose Tracks"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "vanilla-raspberry-ripple",
       "name": {
        "en": "Vanilla Raspberry Ripple",
        "es": "Vainilla con Frambuesa"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "strawberry-lemonade",
       "name": {
        "en": "Strawberry Lemonade",
        "es": "Limonada de Fresa"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "mango",
       "name": {
        "en": "Mango",
        "es": "Mango"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "coconut",
       "name": {
        "en": "Coconut",
        "es": "Coco"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "strawberry-lychee",
       "name": {
        "en": "Strawberry Lychee",
        "es": "Fresa y Lichi"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "cookie-dough",
       "name": {
        "en": "Cookie Dough",
        "es": "Masa de Galleta"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "pretzel-caramel",
       "name": {
        "en": "Pretzel Caramel",
        "es": "Pretzel y Caramelo"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "s-mores",
       "name": {
        "en": "S'mores",
        "es": "S'mores"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "butter-pecan",
       "name": {
        "en": "Butter Pecan",
        "es": "Nuez con Mantequilla"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "chocolate-hazelnut-biscotti",
       "name": {
        "en": "Chocolate Hazelnut Biscotti",
        "es": "Biscotti de Chocolate y Avellana"
       },
       "price": 0,
       "section": {
        "en": "Holiday Flavors",
        "es": "Sabores Navideños"
       },
       "tag": "seasonal"
      },
      {
       "id": "toasted-marshmallow",
       "name": {
        "en": "Toasted Marshmallow",
        "es": "Malvavisco Tostado"
       },
       "price": 0,
       "section": {
        "en": "Holiday Flavors",
        "es": "Sabores Navideños"
       },
       "tag": "seasonal"
      },
      {
       "id": "maple-coffee-cake",
       "name": {
        "en": "Maple Coffee Cake",
        "es": "Pastel de Café con Maple"
       },
       "price": 0,
       "section": {
        "en": "Holiday Flavors",
        "es": "Sabores Navideños"
       },
       "tag": "seasonal"
      },
      {
       "id": "vanilla-bean-chai",
       "name": {
        "en": "Vanilla Bean Chai",
        "es": "Chai de Vainilla"
       },
       "price": 0,
       "section": {
        "en": "Holiday Flavors",
        "es": "Sabores Navideños"
       },
       "tag": "seasonal"
      }
     ]
    },
    {
     "id": "fruit",
     "name": {
      "en": "Fruit",
      "es": "Fruta"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "strawberries",
       "name": {
        "en": "Strawberries",
        "es": "Fresas"
       },
       "price": 0
      },
      {
       "id": "banana",
       "name": {
        "en": "Banana",
        "es": "Plátano"
       },
       "price": 0
      },
      {
       "id": "raspberries",
       "name": {
        "en": "Raspberries",
        "es": "Frambuesas"
       },
       "price": 0
      },
      {
       "id": "blueberries",
       "name": {
        "en": "Blueberries",
        "es": "Arándanos"
       },
       "price": 0
      },
      {
       "id": "none",
       "name": {
        "en": "No fruit",
        "es": "Sin fruta"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "sauce",
     "name": {
      "en": "Sauce",
      "es": "Salsa"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "nutella",
       "name": {
        "en": "Nutella",
        "es": "Nutella"
       },
       "price": 0
      },
      {
       "id": "salted-caramel",
       "name": {
        "en": "Salted Caramel",
        "es": "Caramelo Salado"
       },
       "price": 0
      },
      {
       "id": "hot-fudge",
       "name": {
        "en": "Hot Fudge",
        "es": "Fudge Caliente"
       },
       "price": 0
      },
      {
       "id": "biscoff",
       "name": {
        "en": "Biscoff",
        "es": "Biscoff"
       },
       "price": 0
      },
      {
       "id": "white-chocolate",
       "name": {
        "en": "White Chocolate",
        "es": "Chocolate Blanco"
       },
       "price": 0
      },
      {
       "id": "pistachio-cream",
       "name": {
        "en": "Pistachio Cream",
        "es": "Crema de Pistache"
       },
       "price": 2,
       "tag": "premium"
      },
      {
       "id": "none",
       "name": {
        "en": "No sauce",
        "es": "Sin salsa"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "crunch",
     "name": {
      "en": "Crunch",
      "es": "Crujiente"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "pistachio-crumb",
       "name": {
        "en": "Pistachio Crumb",
        "es": "Migas de Pistache"
       },
       "price": 0
      },
      {
       "id": "candied-pecans",
       "name": {
        "en": "Candied Pecans",
        "es": "Nueces Garapiñadas"
       },
       "price": 0
      },
      {
       "id": "oreo-crumble",
       "name": {
        "en": "Oreo Crumble",
        "es": "Migas de Oreo"
       },
       "price": 0
      },
      {
       "id": "biscoff-crumble",
       "name": {
        "en": "Biscoff Crumble",
        "es": "Migas de Biscoff"
       },
       "price": 0
      },
      {
       "id": "graham-crumble",
       "name": {
        "en": "Graham Crumble",
        "es": "Migas de Graham"
       },
       "price": 0
      },
      {
       "id": "marshmallow",
       "name": {
        "en": "Marshmallow",
        "es": "Malvavisco"
       },
       "price": 0
      },
      {
       "id": "sprinkles",
       "name": {
        "en": "Sprinkles",
        "es": "Chispas"
       },
       "price": 0
      },
      {
       "id": "crispy-kunafa",
       "name": {
        "en": "Crispy Kunafa",
        "es": "Kunafa Crujiente"
       },
       "price": 0
      },
      {
       "id": "none",
       "name": {
        "en": "No crunch",
        "es": "Sin crujiente"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "addons",
     "name": {
      "en": "Add more",
      "es": "Agrega más"
     },
     "type": "multi",
     "required": false,
     "choices": [
      {
       "id": "extra-scoop",
       "name": {
        "en": "Extra scoop",
        "es": "Bola extra"
       },
       "price": 2
      },
      {
       "id": "whipped-cream",
       "name": {
        "en": "Whipped cream",
        "es": "Crema batida"
       },
       "price": 0.75
      },
      {
       "id": "extra-fruit",
       "name": {
        "en": "Extra fruit",
        "es": "Fruta extra"
       },
       "price": 1.5
      },
      {
       "id": "extra-sauce",
       "name": {
        "en": "Extra sauce",
        "es": "Salsa extra"
       },
       "price": 0.75
      },
      {
       "id": "extra-crunch",
       "name": {
        "en": "Extra crunch",
        "es": "Crujiente extra"
       },
       "price": 1
      }
     ]
    }
   ],
   "icon": "🧇"
  },
  {
   "id": 2,
   "cat": "dessert",
   "name": {
    "en": "Brownie",
    "es": "Brownie"
   },
   "desc": {
    "en": "Warm, fudgy brownie",
    "es": "Brownie tibio y húmedo"
   },
   "price": 7.5,
   "sugar": false,
   "spice": false,
   "tags": [],
   "groups": [
    {
     "id": "cream",
     "name": {
      "en": "Cream or Ice Cream",
      "es": "Crema o Helado"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "cf-cheesecake",
       "name": {
        "en": "Cheesecake Cream",
        "es": "Crema de Cheesecake"
       },
       "price": 0,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "cf-marshmallow",
       "name": {
        "en": "Marshmallow Cream",
        "es": "Crema de Malvavisco"
       },
       "price": 0,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "cf-vanilla",
       "name": {
        "en": "Vanilla Cream",
        "es": "Crema de Vainilla"
       },
       "price": 0,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "cf-oreo",
       "name": {
        "en": "Oreo Cream",
        "es": "Crema de Oreo"
       },
       "price": 0,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "cf-biscoff",
       "name": {
        "en": "Biscoff Cream",
        "es": "Crema de Biscoff"
       },
       "price": 1,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "cf-pistachio",
       "name": {
        "en": "Pistachio Cream",
        "es": "Crema de Pistache"
       },
       "price": 1,
       "section": {
        "en": "Cream Filling",
        "es": "Relleno de Crema"
       }
      },
      {
       "id": "ss-vanilla",
       "name": {
        "en": "Vanilla Soft Serve",
        "es": "Helado suave de vainilla"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-chocolate",
       "name": {
        "en": "Chocolate Soft Serve",
        "es": "Helado suave de chocolate"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-coffee",
       "name": {
        "en": "Coffee Soft Serve",
        "es": "Helado suave de café"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-cookies-cream",
       "name": {
        "en": "Cookies & Cream Soft Serve",
        "es": "Helado suave de galletas con crema"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-matcha",
       "name": {
        "en": "Matcha Soft Serve",
        "es": "Helado suave de matcha"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-taro",
       "name": {
        "en": "Taro Soft Serve",
        "es": "Helado suave de taro"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-strawberry",
       "name": {
        "en": "Strawberry Soft Serve",
        "es": "Helado suave de fresa"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "ss-cheesecake",
       "name": {
        "en": "Cheesecake Soft Serve",
        "es": "Helado suave de cheesecake"
       },
       "price": 0,
       "section": {
        "en": "Soft Serve",
        "es": "Helado Suave"
       }
      },
      {
       "id": "blueberry",
       "name": {
        "en": "Blueberry",
        "es": "Arándano"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "moose-tracks",
       "name": {
        "en": "Moose Tracks",
        "es": "Moose Tracks"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "vanilla-raspberry-ripple",
       "name": {
        "en": "Vanilla Raspberry Ripple",
        "es": "Vainilla con Frambuesa"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "strawberry-lemonade",
       "name": {
        "en": "Strawberry Lemonade",
        "es": "Limonada de Fresa"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "mango",
       "name": {
        "en": "Mango",
        "es": "Mango"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "coconut",
       "name": {
        "en": "Coconut",
        "es": "Coco"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "strawberry-lychee",
       "name": {
        "en": "Strawberry Lychee",
        "es": "Fresa y Lichi"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "cookie-dough",
       "name": {
        "en": "Cookie Dough",
        "es": "Masa de Galleta"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "pretzel-caramel",
       "name": {
        "en": "Pretzel Caramel",
        "es": "Pretzel y Caramelo"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "s-mores",
       "name": {
        "en": "S'mores",
        "es": "S'mores"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "butter-pecan",
       "name": {
        "en": "Butter Pecan",
        "es": "Nuez con Mantequilla"
       },
       "price": 0,
       "section": {
        "en": "Hard Ice Cream",
        "es": "Helado"
       }
      },
      {
       "id": "chocolate-hazelnut-biscotti",
       "name": {
        "en": "Chocolate Hazelnut Biscotti",
        "es": "Biscotti de Chocolate y Avellana"
       },
       "price": 0,
       "section": {
        "en": "Holiday Flavors",
        "es": "Sabores Navideños"
       },
       "tag": "seasonal"
      },
      {
       "id": "toasted-marshmallow",
       "name": {
        "en": "Toasted Marshmallow",
        "es": "Malvavisco Tostado"
       },
       "price": 0,
       "section": {
        "en": "Holiday Flavors",
        "es": "Sabores Navideños"
       },
       "tag": "seasonal"
      },
      {
       "id": "maple-coffee-cake",
       "name": {
        "en": "Maple Coffee Cake",
        "es": "Pastel de Café con Maple"
       },
       "price": 0,
       "section": {
        "en": "Holiday Flavors",
        "es": "Sabores Navideños"
       },
       "tag": "seasonal"
      },
      {
       "id": "vanilla-bean-chai",
       "name": {
        "en": "Vanilla Bean Chai",
        "es": "Chai de Vainilla"
       },
       "price": 0,
       "section": {
        "en": "Holiday Flavors",
        "es": "Sabores Navideños"
       },
       "tag": "seasonal"
      }
     ]
    },
    {
     "id": "fruit",
     "name": {
      "en": "Fruit",
      "es": "Fruta"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "strawberries",
       "name": {
        "en": "Strawberries",
        "es": "Fresas"
       },
       "price": 0
      },
      {
       "id": "banana",
       "name": {
        "en": "Banana",
        "es": "Plátano"
       },
       "price": 0
      },
      {
       "id": "raspberries",
       "name": {
        "en": "Raspberries",
        "es": "Frambuesas"
       },
       "price": 0
      },
      {
       "id": "blueberries",
       "name": {
        "en": "Blueberries",
        "es": "Arándanos"
       },
       "price": 0
      },
      {
       "id": "none",
       "name": {
        "en": "No fruit",
        "es": "Sin fruta"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "sauce",
     "name": {
      "en": "Sauce",
      "es": "Salsa"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "nutella",
       "name": {
        "en": "Nutella",
        "es": "Nutella"
       },
       "price": 0
      },
      {
       "id": "salted-caramel",
       "name": {
        "en": "Salted Caramel",
        "es": "Caramelo Salado"
       },
       "price": 0
      },
      {
       "id": "hot-fudge",
       "name": {
        "en": "Hot Fudge",
        "es": "Fudge Caliente"
       },
       "price": 0
      },
      {
       "id": "biscoff",
       "name": {
        "en": "Biscoff",
        "es": "Biscoff"
       },
       "price": 0
      },
      {
       "id": "white-chocolate",
       "name": {
        "en": "White Chocolate",
        "es": "Chocolate Blanco"
       },
       "price": 0
      },
      {
       "id": "pistachio-cream",
       "name": {
        "en": "Pistachio Cream",
        "es": "Crema de Pistache"
       },
       "price": 2,
       "tag": "premium"
      },
      {
       "id": "none",
       "name": {
        "en": "No sauce",
        "es": "Sin salsa"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "crunch",
     "name": {
      "en": "Crunch",
      "es": "Crujiente"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "pistachio-crumb",
       "name": {
        "en": "Pistachio Crumb",
        "es": "Migas de Pistache"
       },
       "price": 0
      },
      {
       "id": "candied-pecans",
       "name": {
        "en": "Candied Pecans",
        "es": "Nueces Garapiñadas"
       },
       "price": 0
      },
      {
       "id": "oreo-crumble",
       "name": {
        "en": "Oreo Crumble",
        "es": "Migas de Oreo"
       },
       "price": 0
      },
      {
       "id": "biscoff-crumble",
       "name": {
        "en": "Biscoff Crumble",
        "es": "Migas de Biscoff"
       },
       "price": 0
      },
      {
       "id": "graham-crumble",
       "name": {
        "en": "Graham Crumble",
        "es": "Migas de Graham"
       },
       "price": 0
      },
      {
       "id": "marshmallow",
       "name": {
        "en": "Marshmallow",
        "es": "Malvavisco"
       },
       "price": 0
      },
      {
       "id": "sprinkles",
       "name": {
        "en": "Sprinkles",
        "es": "Chispas"
       },
       "price": 0
      },
      {
       "id": "crispy-kunafa",
       "name": {
        "en": "Crispy Kunafa",
        "es": "Kunafa Crujiente"
       },
       "price": 0
      },
      {
       "id": "none",
       "name": {
        "en": "No crunch",
        "es": "Sin crujiente"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "addons",
     "name": {
      "en": "Add more",
      "es": "Agrega más"
     },
     "type": "multi",
     "required": false,
     "choices": [
      {
       "id": "extra-scoop",
       "name": {
        "en": "Extra scoop",
        "es": "Bola extra"
       },
       "price": 2
      },
      {
       "id": "whipped-cream",
       "name": {
        "en": "Whipped cream",
        "es": "Crema batida"
       },
       "price": 0.75
      },
      {
       "id": "extra-fruit",
       "name": {
        "en": "Extra fruit",
        "es": "Fruta extra"
       },
       "price": 1.5
      },
      {
       "id": "extra-sauce",
       "name": {
        "en": "Extra sauce",
        "es": "Salsa extra"
       },
       "price": 0.75
      },
      {
       "id": "extra-crunch",
       "name": {
        "en": "Extra crunch",
        "es": "Crujiente extra"
       },
       "price": 1
      }
     ]
    }
   ],
   "icon": "🍫"
  },
  {
   "id": 7,
   "cat": "signature",
   "name": {
    "en": "Signature Croffle",
    "es": "Croffle de la Casa"
   },
   "desc": {
    "en": "Our house croffles, ready to go",
    "es": "Nuestros croffles de la casa"
   },
   "price": 9.99,
   "groups": [
    {
     "id": "flavor",
     "name": {
      "en": "Flavor",
      "es": "Sabor"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "s-mores",
       "name": {
        "en": "S'mores",
        "es": "S'mores"
       },
       "price": 0
      },
      {
       "id": "cookie-butter",
       "name": {
        "en": "Cookie Butter",
        "es": "Crema de Galleta"
       },
       "price": 0
      },
      {
       "id": "strawberry-cheesecake",
       "name": {
        "en": "Strawberry Cheesecake",
        "es": "Cheesecake de Fresa"
       },
       "price": 0
      },
      {
       "id": "peanut-butter-banana",
       "name": {
        "en": "Peanut Butter Banana",
        "es": "Plátano y Crema de Cacahuate"
       },
       "price": 0
      },
      {
       "id": "oreo",
       "name": {
        "en": "Oreo",
        "es": "Oreo"
       },
       "price": 0
      },
      {
       "id": "dubai-chocolate",
       "name": {
        "en": "Dubai Chocolate",
        "es": "Chocolate Dubái"
       },
       "price": 0
      }
     ]
    }
   ],
   "icon": "🧇"
  },
  {
   "id": 3,
   "cat": "holiday",
   "name": {
    "en": "Holiday Croffle",
    "es": "Croffle Navideño"
   },
   "desc": {
    "en": "Built at the Dessert Station with a holiday flavor scoop",
    "es": "Preparado en la Estación de Postres con helado navideño"
   },
   "price": 9.99,
   "sugar": false,
   "spice": false,
   "tags": [
    {
     "key": "holiday",
     "cls": "new"
    }
   ],
   "groups": [
    {
     "id": "holiday",
     "name": {
      "en": "Holiday Flavor",
      "es": "Sabor Navideño"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "choc-hazelnut-biscotti",
       "name": {
        "en": "Chocolate Hazelnut Biscotti",
        "es": "Biscotti de Chocolate y Avellana"
       },
       "price": 0,
       "tag": "seasonal"
      },
      {
       "id": "toasted-marshmallow",
       "name": {
        "en": "Toasted Marshmallow",
        "es": "Malvavisco Tostado"
       },
       "price": 0,
       "tag": "seasonal"
      },
      {
       "id": "maple-coffee-cake",
       "name": {
        "en": "Maple Coffee Cake",
        "es": "Pastel de Café con Arce"
       },
       "price": 0,
       "tag": "seasonal"
      },
      {
       "id": "vanilla-bean-chai",
       "name": {
        "en": "Vanilla Bean Chai",
        "es": "Chai de Vainilla"
       },
       "price": 0,
       "tag": "seasonal"
      }
     ]
    },
    {
     "id": "fruit",
     "name": {
      "en": "Fruit",
      "es": "Fruta"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "strawberries",
       "name": {
        "en": "Strawberries",
        "es": "Fresas"
       },
       "price": 0
      },
      {
       "id": "banana",
       "name": {
        "en": "Banana",
        "es": "Plátano"
       },
       "price": 0
      },
      {
       "id": "raspberries",
       "name": {
        "en": "Raspberries",
        "es": "Frambuesas"
       },
       "price": 0
      },
      {
       "id": "blueberries",
       "name": {
        "en": "Blueberries",
        "es": "Arándanos"
       },
       "price": 0
      },
      {
       "id": "none",
       "name": {
        "en": "No fruit",
        "es": "Sin fruta"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "sauce",
     "name": {
      "en": "Sauce",
      "es": "Salsa"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "nutella",
       "name": {
        "en": "Nutella",
        "es": "Nutella"
       },
       "price": 0
      },
      {
       "id": "salted-caramel",
       "name": {
        "en": "Salted Caramel",
        "es": "Caramelo Salado"
       },
       "price": 0
      },
      {
       "id": "hot-fudge",
       "name": {
        "en": "Hot Fudge",
        "es": "Fudge Caliente"
       },
       "price": 0
      },
      {
       "id": "biscoff",
       "name": {
        "en": "Biscoff",
        "es": "Biscoff"
       },
       "price": 0
      },
      {
       "id": "white-chocolate",
       "name": {
        "en": "White Chocolate",
        "es": "Chocolate Blanco"
       },
       "price": 0
      },
      {
       "id": "pistachio-cream",
       "name": {
        "en": "Pistachio Cream",
        "es": "Crema de Pistache"
       },
       "price": 2,
       "tag": "premium"
      },
      {
       "id": "none",
       "name": {
        "en": "No sauce",
        "es": "Sin salsa"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "crunch",
     "name": {
      "en": "Crunch",
      "es": "Crujiente"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "pistachio-crumb",
       "name": {
        "en": "Pistachio Crumb",
        "es": "Migas de Pistache"
       },
       "price": 0
      },
      {
       "id": "candied-pecans",
       "name": {
        "en": "Candied Pecans",
        "es": "Nueces Garapiñadas"
       },
       "price": 0
      },
      {
       "id": "oreo-crumble",
       "name": {
        "en": "Oreo Crumble",
        "es": "Migas de Oreo"
       },
       "price": 0
      },
      {
       "id": "biscoff-crumble",
       "name": {
        "en": "Biscoff Crumble",
        "es": "Migas de Biscoff"
       },
       "price": 0
      },
      {
       "id": "graham-crumble",
       "name": {
        "en": "Graham Crumble",
        "es": "Migas de Graham"
       },
       "price": 0
      },
      {
       "id": "marshmallow",
       "name": {
        "en": "Marshmallow",
        "es": "Malvavisco"
       },
       "price": 0
      },
      {
       "id": "sprinkles",
       "name": {
        "en": "Sprinkles",
        "es": "Chispas"
       },
       "price": 0
      },
      {
       "id": "crispy-kunafa",
       "name": {
        "en": "Crispy Kunafa",
        "es": "Kunafa Crujiente"
       },
       "price": 0
      },
      {
       "id": "none",
       "name": {
        "en": "No crunch",
        "es": "Sin crujiente"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "addons",
     "name": {
      "en": "Add more",
      "es": "Agrega más"
     },
     "type": "multi",
     "required": false,
     "choices": [
      {
       "id": "extra-scoop",
       "name": {
        "en": "Extra scoop",
        "es": "Bola extra"
       },
       "price": 2
      },
      {
       "id": "whipped-cream",
       "name": {
        "en": "Whipped cream",
        "es": "Crema batida"
       },
       "price": 0.75
      },
      {
       "id": "extra-fruit",
       "name": {
        "en": "Extra fruit",
        "es": "Fruta extra"
       },
       "price": 1.5
      },
      {
       "id": "extra-sauce",
       "name": {
        "en": "Extra sauce",
        "es": "Salsa extra"
       },
       "price": 0.75
      },
      {
       "id": "extra-crunch",
       "name": {
        "en": "Extra crunch",
        "es": "Crujiente extra"
       },
       "price": 1
      }
     ]
    }
   ],
   "icon": "venues/soreal/icons/holiday-croffle.svg"
  },
  {
   "id": 4,
   "cat": "holiday",
   "name": {
    "en": "Holiday Brownie",
    "es": "Brownie Navideño"
   },
   "desc": {
    "en": "Warm brownie with a holiday flavor scoop",
    "es": "Brownie tibio con helado navideño"
   },
   "price": 7.5,
   "sugar": false,
   "spice": false,
   "tags": [
    {
     "key": "holiday",
     "cls": "new"
    }
   ],
   "groups": [
    {
     "id": "holiday",
     "name": {
      "en": "Holiday Flavor",
      "es": "Sabor Navideño"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "choc-hazelnut-biscotti",
       "name": {
        "en": "Chocolate Hazelnut Biscotti",
        "es": "Biscotti de Chocolate y Avellana"
       },
       "price": 0,
       "tag": "seasonal"
      },
      {
       "id": "toasted-marshmallow",
       "name": {
        "en": "Toasted Marshmallow",
        "es": "Malvavisco Tostado"
       },
       "price": 0,
       "tag": "seasonal"
      },
      {
       "id": "maple-coffee-cake",
       "name": {
        "en": "Maple Coffee Cake",
        "es": "Pastel de Café con Arce"
       },
       "price": 0,
       "tag": "seasonal"
      },
      {
       "id": "vanilla-bean-chai",
       "name": {
        "en": "Vanilla Bean Chai",
        "es": "Chai de Vainilla"
       },
       "price": 0,
       "tag": "seasonal"
      }
     ]
    },
    {
     "id": "fruit",
     "name": {
      "en": "Fruit",
      "es": "Fruta"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "strawberries",
       "name": {
        "en": "Strawberries",
        "es": "Fresas"
       },
       "price": 0
      },
      {
       "id": "banana",
       "name": {
        "en": "Banana",
        "es": "Plátano"
       },
       "price": 0
      },
      {
       "id": "raspberries",
       "name": {
        "en": "Raspberries",
        "es": "Frambuesas"
       },
       "price": 0
      },
      {
       "id": "blueberries",
       "name": {
        "en": "Blueberries",
        "es": "Arándanos"
       },
       "price": 0
      },
      {
       "id": "none",
       "name": {
        "en": "No fruit",
        "es": "Sin fruta"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "sauce",
     "name": {
      "en": "Sauce",
      "es": "Salsa"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "nutella",
       "name": {
        "en": "Nutella",
        "es": "Nutella"
       },
       "price": 0
      },
      {
       "id": "salted-caramel",
       "name": {
        "en": "Salted Caramel",
        "es": "Caramelo Salado"
       },
       "price": 0
      },
      {
       "id": "hot-fudge",
       "name": {
        "en": "Hot Fudge",
        "es": "Fudge Caliente"
       },
       "price": 0
      },
      {
       "id": "biscoff",
       "name": {
        "en": "Biscoff",
        "es": "Biscoff"
       },
       "price": 0
      },
      {
       "id": "white-chocolate",
       "name": {
        "en": "White Chocolate",
        "es": "Chocolate Blanco"
       },
       "price": 0
      },
      {
       "id": "pistachio-cream",
       "name": {
        "en": "Pistachio Cream",
        "es": "Crema de Pistache"
       },
       "price": 2,
       "tag": "premium"
      },
      {
       "id": "none",
       "name": {
        "en": "No sauce",
        "es": "Sin salsa"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "crunch",
     "name": {
      "en": "Crunch",
      "es": "Crujiente"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "pistachio-crumb",
       "name": {
        "en": "Pistachio Crumb",
        "es": "Migas de Pistache"
       },
       "price": 0
      },
      {
       "id": "candied-pecans",
       "name": {
        "en": "Candied Pecans",
        "es": "Nueces Garapiñadas"
       },
       "price": 0
      },
      {
       "id": "oreo-crumble",
       "name": {
        "en": "Oreo Crumble",
        "es": "Migas de Oreo"
       },
       "price": 0
      },
      {
       "id": "biscoff-crumble",
       "name": {
        "en": "Biscoff Crumble",
        "es": "Migas de Biscoff"
       },
       "price": 0
      },
      {
       "id": "graham-crumble",
       "name": {
        "en": "Graham Crumble",
        "es": "Migas de Graham"
       },
       "price": 0
      },
      {
       "id": "marshmallow",
       "name": {
        "en": "Marshmallow",
        "es": "Malvavisco"
       },
       "price": 0
      },
      {
       "id": "sprinkles",
       "name": {
        "en": "Sprinkles",
        "es": "Chispas"
       },
       "price": 0
      },
      {
       "id": "crispy-kunafa",
       "name": {
        "en": "Crispy Kunafa",
        "es": "Kunafa Crujiente"
       },
       "price": 0
      },
      {
       "id": "none",
       "name": {
        "en": "No crunch",
        "es": "Sin crujiente"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "addons",
     "name": {
      "en": "Add more",
      "es": "Agrega más"
     },
     "type": "multi",
     "required": false,
     "choices": [
      {
       "id": "extra-scoop",
       "name": {
        "en": "Extra scoop",
        "es": "Bola extra"
       },
       "price": 2
      },
      {
       "id": "whipped-cream",
       "name": {
        "en": "Whipped cream",
        "es": "Crema batida"
       },
       "price": 0.75
      },
      {
       "id": "extra-fruit",
       "name": {
        "en": "Extra fruit",
        "es": "Fruta extra"
       },
       "price": 1.5
      },
      {
       "id": "extra-sauce",
       "name": {
        "en": "Extra sauce",
        "es": "Salsa extra"
       },
       "price": 0.75
      },
      {
       "id": "extra-crunch",
       "name": {
        "en": "Extra crunch",
        "es": "Crujiente extra"
       },
       "price": 1
      }
     ]
    }
   ],
   "icon": "venues/soreal/icons/holiday-brownie.svg"
  },
  {
   "id": 5,
   "cat": "holiday",
   "name": {
    "en": "Holiday Latte",
    "es": "Latte Navideño"
   },
   "desc": {
    "en": "Seasonal holiday flavors, hot or iced",
    "es": "Sabores navideños de temporada, caliente o frío"
   },
   "price": 5.5,
   "sugar": false,
   "spice": false,
   "tags": [
    {
     "key": "holiday",
     "cls": "new"
    }
   ],
   "groups": [
    {
     "id": "holiday",
     "name": {
      "en": "Holiday Flavor",
      "es": "Sabor Navideño"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "choc-hazelnut-biscotti",
       "name": {
        "en": "Chocolate Hazelnut Biscotti",
        "es": "Biscotti de Chocolate y Avellana"
       },
       "price": 0.5,
       "tag": "seasonal"
      },
      {
       "id": "toasted-marshmallow",
       "name": {
        "en": "Toasted Marshmallow",
        "es": "Malvavisco Tostado"
       },
       "price": 0.5,
       "tag": "seasonal"
      },
      {
       "id": "maple-coffee-cake",
       "name": {
        "en": "Maple Coffee Cake",
        "es": "Pastel de Café con Arce"
       },
       "price": 0.5,
       "tag": "seasonal"
      },
      {
       "id": "vanilla-bean-chai",
       "name": {
        "en": "Vanilla Bean Chai",
        "es": "Chai de Vainilla"
       },
       "price": 0.5,
       "tag": "seasonal"
      }
     ]
    },
    {
     "id": "temp",
     "name": {
      "en": "Hot or Iced",
      "es": "Caliente o Frío"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "hot",
       "name": {
        "en": "Hot",
        "es": "Caliente"
       },
       "price": 0
      },
      {
       "id": "iced",
       "name": {
        "en": "Iced",
        "es": "Frío"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "foam",
     "name": {
      "en": "Cold Foam",
      "es": "Espuma Fría"
     },
     "type": "multi",
     "required": false,
     "choices": [
      {
       "id": "cold-foam",
       "name": {
        "en": "Add cold foam",
        "es": "Agregar espuma fría"
       },
       "price": 1
      }
     ]
    }
   ],
   "icon": "venues/soreal/icons/holiday-latte.svg"
  },
  {
   "id": 6,
   "cat": "cookies",
   "name": {
    "en": "Cookie",
    "es": "Galleta"
   },
   "desc": {
    "en": "Nine flavors to choose from",
    "es": "Nueve sabores para elegir"
   },
   "price": 3.99,
   "sugar": false,
   "spice": false,
   "tags": [],
   "groups": [
    {
     "id": "type",
     "name": {
      "en": "Flavor",
      "es": "Sabor"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "chocolate-chip",
       "name": {
        "en": "Chocolate Chip",
        "es": "Chispas de Chocolate"
       },
       "price": 0
      },
      {
       "id": "oatmeal-raisin",
       "name": {
        "en": "Oatmeal Raisin",
        "es": "Avena con Pasas"
       },
       "price": 0
      },
      {
       "id": "snickerdoodle",
       "name": {
        "en": "Snickerdoodle",
        "es": "Snickerdoodle"
       },
       "price": 0
      },
      {
       "id": "toffee-crunch",
       "name": {
        "en": "Toffee Crunch",
        "es": "Toffee Crujiente"
       },
       "price": 0
      },
      {
       "id": "chocolate-chip-walnut",
       "name": {
        "en": "Chocolate Chip Walnut",
        "es": "Chispas de Chocolate y Nuez"
       },
       "price": 0
      },
      {
       "id": "milk-chocolate-chunk",
       "name": {
        "en": "Milk Chocolate Chunk",
        "es": "Trozos de Chocolate con Leche"
       },
       "price": 0
      },
      {
       "id": "brownie",
       "name": {
        "en": "Brownie",
        "es": "Brownie"
       },
       "price": 0
      },
      {
       "id": "kitchen-sink",
       "name": {
        "en": "Kitchen Sink",
        "es": "Kitchen Sink"
       },
       "price": 0
      },
      {
       "id": "peanut-butter",
       "name": {
        "en": "Peanut Butter",
        "es": "Crema de Cacahuate"
       },
       "price": 0
      }
     ]
    }
   ],
   "icon": "🍪"
  },
  {
   "id": 12,
   "cat": "drinks",
   "name": {
    "en": "Latte",
    "es": "Latte"
   },
   "desc": {
    "en": "Hot or iced. Add flavors for $0.50 each.",
    "es": "Caliente o frío. Sabores por $0.50 c/u."
   },
   "price": 5.5,
   "sugar": false,
   "spice": false,
   "tags": [],
   "groups": [
    {
     "id": "temp",
     "name": {
      "en": "Hot or Iced",
      "es": "Caliente o Frío"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "hot",
       "name": {
        "en": "Hot",
        "es": "Caliente"
       },
       "price": 0
      },
      {
       "id": "iced",
       "name": {
        "en": "Iced",
        "es": "Frío"
       },
       "price": 0
      }
     ]
    },
    {
     "id": "flavor",
     "name": {
      "en": "Flavors (+$0.50 each)",
      "es": "Sabores (+$0.50 c/u)"
     },
     "type": "multi",
     "required": false,
     "choices": [
      {
       "id": "caramel",
       "name": {
        "en": "Caramel",
        "es": "Caramelo"
       },
       "price": 0.5
      },
      {
       "id": "vanilla",
       "name": {
        "en": "Vanilla",
        "es": "Vainilla"
       },
       "price": 0.5
      },
      {
       "id": "hazelnut-swirl",
       "name": {
        "en": "Hazelnut Swirl",
        "es": "Avellana"
       },
       "price": 0.5
      },
      {
       "id": "cookie-butter",
       "name": {
        "en": "Cookie Butter",
        "es": "Crema de Galleta"
       },
       "price": 0.5
      },
      {
       "id": "cinnamon-bun",
       "name": {
        "en": "Cinnamon Bun",
        "es": "Rol de Canela"
       },
       "price": 0.5
      },
      {
       "id": "maple-brown-sugar",
       "name": {
        "en": "Maple Brown Sugar",
        "es": "Arce y Azúcar Morena"
       },
       "price": 0.5
      }
     ],
     "max": 3
    },
    {
     "id": "foam",
     "name": {
      "en": "Cold Foam",
      "es": "Espuma Fría"
     },
     "type": "multi",
     "required": false,
     "choices": [
      {
       "id": "cold-foam",
       "name": {
        "en": "Add cold foam",
        "es": "Agregar espuma fría"
       },
       "price": 1
      }
     ]
    }
   ],
   "icon": "☕"
  },
  {
   "id": 13,
   "cat": "drinks",
   "name": {
    "en": "Matcha",
    "es": "Matcha"
   },
   "desc": {
    "en": "Iced matcha latte",
    "es": "Matcha latte frío"
   },
   "price": 6.99,
   "sugar": false,
   "spice": false,
   "tags": [],
   "groups": [
    {
     "id": "flavor",
     "name": {
      "en": "Flavor",
      "es": "Sabor"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "strawberry",
       "name": {
        "en": "Strawberry",
        "es": "Fresa"
       },
       "price": 0
      },
      {
       "id": "mango",
       "name": {
        "en": "Mango",
        "es": "Mango"
       },
       "price": 0
      },
      {
       "id": "brown-sugar",
       "name": {
        "en": "Brown Sugar",
        "es": "Azúcar Morena"
       },
       "price": 0
      },
      {
       "id": "black-sesame",
       "name": {
        "en": "Black Sesame",
        "es": "Ajonjolí Negro"
       },
       "price": 0
      },
      {
       "id": "vanilla",
       "name": {
        "en": "Vanilla",
        "es": "Vainilla"
       },
       "price": 0
      },
      {
       "id": "caramel",
       "name": {
        "en": "Caramel",
        "es": "Caramelo"
       },
       "price": 0
      },
      {
       "id": "lavender",
       "name": {
        "en": "Lavender",
        "es": "Lavanda"
       },
       "price": 0
      },
      {
       "id": "pumpkin-spice",
       "name": {
        "en": "Pumpkin Spice",
        "es": "Especias de Calabaza"
       },
       "price": 0,
       "tag": "seasonal"
      }
     ]
    },
    {
     "id": "foam",
     "name": {
      "en": "Cold Foam",
      "es": "Espuma Fría"
     },
     "type": "multi",
     "required": false,
     "choices": [
      {
       "id": "cold-foam",
       "name": {
        "en": "Add cold foam",
        "es": "Agregar espuma fría"
       },
       "price": 1
      }
     ]
    }
   ],
   "icon": "🍵"
  },
  {
   "id": 14,
   "cat": "drinks",
   "name": {
    "en": "Bubble Tea",
    "es": "Té de Burbujas"
   },
   "desc": {
    "en": "Fruit tea with pearls",
    "es": "Té de frutas con perlas"
   },
   "price": 5.99,
   "sugar": false,
   "spice": false,
   "tags": [],
   "groups": [
    {
     "id": "size",
     "name": {
      "en": "Size",
      "es": "Tamaño"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "medium",
       "name": {
        "en": "Medium",
        "es": "Mediano"
       },
       "price": 0
      },
      {
       "id": "large",
       "name": {
        "en": "Large",
        "es": "Grande"
       },
       "price": 1
      }
     ]
    },
    {
     "id": "flavor",
     "name": {
      "en": "Flavor",
      "es": "Sabor"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "strawberry",
       "name": {
        "en": "Strawberry",
        "es": "Fresa"
       },
       "price": 0
      },
      {
       "id": "mango",
       "name": {
        "en": "Mango",
        "es": "Mango"
       },
       "price": 0
      },
      {
       "id": "lychee",
       "name": {
        "en": "Lychee",
        "es": "Lichi"
       },
       "price": 0
      },
      {
       "id": "passion-fruit",
       "name": {
        "en": "Passion Fruit",
        "es": "Maracuyá"
       },
       "price": 0
      },
      {
       "id": "pineapple",
       "name": {
        "en": "Pineapple",
        "es": "Piña"
       },
       "price": 0
      },
      {
       "id": "lemon",
       "name": {
        "en": "Lemon",
        "es": "Limón"
       },
       "price": 0
      },
      {
       "id": "peach",
       "name": {
        "en": "Peach",
        "es": "Durazno"
       },
       "price": 0
      }
     ]
    }
   ],
   "icon": "🧋"
  },
  {
   "id": 15,
   "cat": "breakfast",
   "name": {
    "en": "Avocado Toast",
    "es": "Tostada de Aguacate"
   },
   "desc": {
    "en": "Choose toast or croffle",
    "es": "Elige pan tostado o croffle"
   },
   "price": 9,
   "sugar": false,
   "spice": false,
   "tags": [],
   "groups": [
    {
     "id": "base",
     "name": {
      "en": "Served on",
      "es": "Servido en"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "toast",
       "name": {
        "en": "Toast",
        "es": "Pan tostado"
       },
       "price": 0
      },
      {
       "id": "croffle",
       "name": {
        "en": "Croffle",
        "es": "Croffle"
       },
       "price": 0
      }
     ]
    }
   ],
   "icon": "🥑"
  },
  {
   "id": 16,
   "cat": "breakfast",
   "name": {
    "en": "Nutella Toast",
    "es": "Tostada de Nutella"
   },
   "desc": {
    "en": "",
    "es": ""
   },
   "price": 7,
   "sugar": false,
   "spice": false,
   "tags": [],
   "groups": [],
   "icon": "🍞"
  },
  {
   "id": 19,
   "cat": "bakery",
   "name": {
    "en": "Croissant",
    "es": "Croissant"
   },
   "desc": {
    "en": "Butter, chocolate, almond or pistachio",
    "es": "De mantequilla, chocolate, almendra o pistache"
   },
   "price": 4.5,
   "sugar": false,
   "spice": false,
   "tags": [],
   "groups": [
    {
     "id": "type",
     "name": {
      "en": "Type",
      "es": "Tipo"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "butter",
       "name": {
        "en": "Butter",
        "es": "Mantequilla"
       },
       "price": 0
      },
      {
       "id": "chocolate",
       "name": {
        "en": "Chocolate",
        "es": "Chocolate"
       },
       "price": 0.49
      },
      {
       "id": "almond",
       "name": {
        "en": "Almond",
        "es": "Almendra"
       },
       "price": 1
      },
      {
       "id": "pistachio",
       "name": {
        "en": "Pistachio",
        "es": "Pistache"
       },
       "price": 2.25
      }
     ]
    }
   ],
   "icon": "🥐"
  },
  {
   "id": 26,
   "cat": "specials",
   "name": {
    "en": "Coffee & Pastry Combo",
    "es": "Combo Café y Pan"
   },
   "desc": {
    "en": "Any croissant + regular coffee. Save $1.00",
    "es": "Cualquier croissant + café regular. Ahorra $1.00"
   },
   "price": 2,
   "sugar": false,
   "spice": false,
   "tags": [
    {
     "key": "combo",
     "cls": ""
    }
   ],
   "groups": [
    {
     "id": "pastry",
     "name": {
      "en": "Choose your pastry",
      "es": "Elige tu pan"
     },
     "type": "single",
     "required": true,
     "choices": [
      {
       "id": "butter-croissant",
       "name": {
        "en": "Butter Croissant",
        "es": "Croissant de Mantequilla"
       },
       "price": 4.5
      },
      {
       "id": "chocolate-croissant",
       "name": {
        "en": "Chocolate Croissant",
        "es": "Croissant de Chocolate"
       },
       "price": 4.99
      },
      {
       "id": "almond-croissant",
       "name": {
        "en": "Almond Croissant",
        "es": "Croissant de Almendra"
       },
       "price": 5.5
      },
      {
       "id": "pistachio-croissant",
       "name": {
        "en": "Pistachio Croissant",
        "es": "Croissant de Pistache"
       },
       "price": 6.75
      }
     ]
    }
   ],
   "icon": "venues/soreal/icons/coffee-pastry.svg"
  }
 ],
 "api": "https://api-soreal.sueartstudios.com",
 "orderOnline": "https://toast.app/r/soreal-bakery-5-washington-street/order",
 "assistant": false,
 "home": {
  "logo": "venues/soreal/logo.png",
  "logoLight": "venues/soreal/logo-light.png",
  "hero": "venues/soreal/hero.jpg",
  "heroAlt": {
   "en": "Cafe, Treats & More — latte and ice cream",
   "es": "Café, postres y más — latte y helado"
  },
  "socials": {
   "instagram": "",
   "facebook": "",
   "tiktok": ""
  },
  "phone": "",
  "celebrationsIntro": {
   "en": "Birthdays, anniversaries, graduations or a team treat — tell us about your celebration and we will get back to you to plan it.",
   "es": "Cumpleaños, aniversarios, graduaciones o un detalle para tu equipo: cuéntanos de tu celebración y te contactaremos para planearla."
  },
  "signupIntro": {
   "en": "Be the first to hear about new flavors, offers and events.",
   "es": "Entérate primero de nuevos sabores, ofertas y eventos."
  }
 }
};
