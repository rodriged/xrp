/* Venue: Ideal Café & Creamery. Data only (valid JSON after "window.VENUE ="): the server reads this same file.
   Items need a unique whole-number id. Option groups: see venue.js (top) for the format. */
window.VENUE = {
 "id": "ideal",
 "brand": {
  "name": "Ideal Café & Creamery",
  "short": "Ideal",
  "wordmark": "Ideal Café & Creamery",
  "title": {
   "en": "Ideal Cafe & Creamery — Dessert Menu",
   "es": "Ideal Café & Creamery — Menú"
  },
  "cssVars": {}
 },
 "categories": [
  {
   "id": "drinks",
   "name": {
    "en": "Drinks",
    "es": "Bebidas"
   },
   "icon": "☕"
  },
  {
   "id": "food",
   "name": {
    "en": "Food",
    "es": "Comida"
   },
   "icon": "🍽"
  },
  {
   "id": "desserts",
   "name": {
    "en": "Desserts",
    "es": "Postres"
   },
   "icon": "🍰"
  },
  {
   "id": "brunch",
   "name": {
    "en": "Brunch",
    "es": "Brunch"
   },
   "icon": "🍳"
  }
 ],
 "specials": [
  2,
  6
 ],
 "tagLabels": {
  "en": {
   "vegan": "Vegan",
   "signature": "Signature",
   "cal500": "Calories 500",
   "cal200": "Calories 200",
   "iced": "Iced",
   "new": "New",
   "cal300": "Calories 300",
   "hot": "Hot",
   "veg": "Veg",
   "cal400": "Calories 400",
   "cal100": "Calories 100",
   "chefPick": "Chef Pick",
   "cal600": "Calories 600"
  },
  "es": {
   "vegan": "Vegano",
   "signature": "Especialidad",
   "cal500": "500 calorías",
   "cal200": "200 calorías",
   "iced": "Frío",
   "new": "Nuevo",
   "cal300": "300 calorías",
   "hot": "Caliente",
   "veg": "Vegetariano",
   "cal400": "400 calorías",
   "cal100": "100 calorías",
   "chefPick": "Recomendado del chef",
   "cal600": "600 calorías"
  }
 },
 "items": [
  {
   "id": 9,
   "cat": "desserts",
   "name": {
    "en": "Mexican Ice Cream",
    "es": "Helado Mexicano"
   },
   "desc": {
    "en": "Cinnamon and cajeta swirl, toasted pecans, chili-spiced chocolate shell",
    "es": "Remolino de canela y cajeta, nueces tostadas, cobertura de chocolate con chile"
   },
   "price": 8.5,
   "tags": [
    {
     "key": "signature",
     "cls": ""
    },
    {
     "key": "new",
     "cls": "new"
    },
    {
     "key": "cal400",
     "cls": ""
    }
   ],
   "videoSrc": "public/venues/ideal/Mexican-Ice-Cream.mp4",
   "thumb": "public/venues/ideal/Mexican-Ice-Cream.jpg",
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
   "desc": {
    "en": "Jerk-spiced chicken, penne, bell peppers, creamy coconut-tomato sauce",
    "es": "Pollo especiado estilo jerk, penne, pimientos, salsa cremosa de coco y tomate"
   },
   "price": 17,
   "tags": [
    {
     "key": "hot",
     "cls": "hot"
    },
    {
     "key": "new",
     "cls": "new"
    },
    {
     "key": "cal600",
     "cls": ""
    }
   ],
   "videoSrc": "public/venues/ideal/Rasta-Pasta.mp4",
   "thumb": "public/venues/ideal/Rasta-Pasta.jpg",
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
   "desc": {
    "en": "Single-origin espresso, black sesame paste, oat milk, light foam",
    "es": "Espresso de origen único, pasta de sésamo negro, leche de avena, espuma ligera"
   },
   "price": 6.5,
   "tags": [
    {
     "key": "vegan",
     "cls": "veg"
    },
    {
     "key": "signature",
     "cls": ""
    },
    {
     "key": "cal200",
     "cls": ""
    }
   ],
   "videoSrc": "public/venues/ideal/black-sesame-latte.mp4",
   "thumb": "public/venues/ideal/0.jpg",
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
   "desc": {
    "en": "Slow-steeped 18h cold brew, yuzu syrup, sparkling water, ice",
    "es": "Café frío infusionado 18h, jarabe de yuzu, agua con gas, hielo"
   },
   "price": 7,
   "tags": [
    {
     "key": "iced",
     "cls": ""
    },
    {
     "key": "new",
     "cls": "new"
    },
    {
     "key": "cal300",
     "cls": ""
    }
   ],
   "videoSrc": "public/venues/ideal/yuzu-cold-brew.mp4",
   "thumb": "public/venues/ideal/2.jpg",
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
   "desc": {
    "en": "Crispy shell tacos with shredded chicken, avocado, lettuce, cheese, and pico de gallo",
    "es": "Tacos de concha crujiente con pollo deshebrado, aguacate, lechuga, queso y pico de gallo"
   },
   "price": 14,
   "tags": [
    {
     "key": "signature",
     "cls": ""
    },
    {
     "key": "cal200",
     "cls": ""
    }
   ],
   "videoSrc": "public/venues/ideal/crispy-tacos.mp4",
   "thumb": "public/venues/ideal/1.jpg",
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
   "desc": {
    "en": "Spiced tomatillo sauce, poached eggs, cotija, cilantro, warm pita",
    "es": "Salsa especiada de tomatillo, huevos escalfados, queso cotija, cilantro, pan pita caliente"
   },
   "price": 15.5,
   "tags": [
    {
     "key": "hot",
     "cls": "hot"
    },
    {
     "key": "veg",
     "cls": "veg"
    },
    {
     "key": "cal400",
     "cls": ""
    }
   ],
   "videoSrc": "public/venues/ideal/shakshuka-verde.mp4",
   "thumb": "public/venues/ideal/4.jpg",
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
   "desc": {
    "en": "Grilled sourdough, whipped ricotta, truffle honey, and shaved black truffle",
    "es": "Pan de masa madre a la parrilla, ricotta batida, miel de trufa y trufa negra en láminas"
   },
   "price": 9,
   "tags": [
    {
     "key": "signature",
     "cls": ""
    },
    {
     "key": "cal100",
     "cls": ""
    }
   ],
   "videoSrc": "public/venues/ideal/truffle-ricotta-toast.mp4",
   "thumb": "public/venues/ideal/3.jpg",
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
   "desc": {
    "en": "Ultra-creamy cream cheese, caramelised top, vanilla bean, berry compote",
    "es": "Queso crema ultra cremoso, superficie caramelizada, vainilla natural, compota de bayas"
   },
   "price": 7.5,
   "tags": [
    {
     "key": "vegan",
     "cls": "veg"
    },
    {
     "key": "new",
     "cls": "new"
    },
    {
     "key": "cal500",
     "cls": ""
    }
   ],
   "videoSrc": "public/venues/ideal/burnt-basque-cheesecake.mp4",
   "thumb": "public/venues/ideal/5.jpg",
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
   "desc": {
    "en": "White miso glaze, forbidden rice, pickled daikon, sesame, scallion",
    "es": "Glaseado de miso blanco, arroz prohibido, daikon encurtido, sésamo, cebolleta"
   },
   "price": 18,
   "tags": [
    {
     "key": "hot",
     "cls": "hot"
    },
    {
     "key": "chefPick",
     "cls": ""
    },
    {
     "key": "cal400",
     "cls": ""
    }
   ],
   "videoSrc": "public/venues/ideal/miso-roasted-salmon.mp4",
   "thumb": "public/venues/ideal/7.jpg",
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
   "desc": {
    "en": "Layered ceremonial matcha and roasted hojicha, oat milk, honey foam",
    "es": "Capas de matcha ceremonial y hojicha tostado, leche de avena, espuma de miel"
   },
   "price": 9,
   "tags": [
    {
     "key": "signature",
     "cls": ""
    },
    {
     "key": "cal100",
     "cls": ""
    }
   ],
   "videoSrc": "public/venues/ideal/match-hojicha-split.mp4",
   "thumb": "public/venues/ideal/6.jpg",
   "sugar": false,
   "spice": false
  }
 ],
 "api": "https://api.sueartstudios.com",
 "assistant": true,
 "home": {
  "logo": "",
  "hero": "",
  "socials": {
   "instagram": "",
   "facebook": "",
   "tiktok": ""
  },
  "phone": ""
 }
};
