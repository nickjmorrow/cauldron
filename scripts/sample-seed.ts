// Made-up meals for the sample server (scripts/sample-server): a base day, what each meal is made of, and a few
// things made ahead, so the Day, Prep and shopping pages have something to show. Run with CAULDRON_DB set to a
// throwaway database; never the real one.
import { getDb } from "../lib/db.ts";
import { parseComponent, saveComponent } from "../lib/components.ts";
import { saveTool } from "../lib/equipment.ts";
import { setMealPrep } from "../lib/prep-guide.ts";
import { getOnlyDay } from "../lib/queries.ts";
import { parseRecipe, saveRecipe } from "../lib/recipes.ts";

if (!process.env.CAULDRON_DB || process.env.CAULDRON_DB.endsWith("cauldron.db")) throw new Error("Set CAULDRON_DB to a throwaway database.");
const db = getDb();
const id = (sql: string, ...args: (string | number | null)[]) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const day = getOnlyDay().id;
const nutrients = (calories: number, protein: number) => JSON.stringify({ calories, protein });
const ingredient = (name: string, serving: string, aisle: string, shop = "", rawPerCooked: number | null = null, n = nutrients(100, 5)) =>
  id(
    "INSERT INTO ingredients (name, serving, status, aisle, shop_name, raw_per_cooked, nutrients) VALUES (?, ?, 'approved', ?, ?, ?, ?)",
    name,
    serving,
    aisle,
    shop,
    rawPerCooked,
    n,
  );
const meal = (name: string, items: [number, number][]) => {
  const m = id("INSERT INTO meals (name, status) VALUES (?, 'approved')", name);
  for (const [ing, qty] of items) db.prepare("INSERT INTO meal_items (meal_id, ingredient_id, qty) VALUES (?, ?, ?)").run(m, ing, qty);
  return m;
};
const slot = (name: string, position: number) => id("INSERT INTO day_slots (day_id, name, position) VALUES (?, ?, ?)", day, name, position);
const option = (s: number, m: number, part: number, times: number | null = null) =>
  id("INSERT INTO slot_options (slot_id, meal_id, part, is_planned, times_per_week) VALUES (?, ?, ?, 0, ?)", s, m, part, times);
const component = (input: Record<string, unknown>) => {
  const parsed = parseComponent(input);
  if ("error" in parsed) throw new Error(parsed.error);
  saveComponent(parsed);
};

const oats = ingredient("Rolled oats, dry", "100 g", "7", "Rolled oats"),
  milk = ingredient("Oat milk", "1 cup (240 ml)", "Dairy & eggs"),
  berries = ingredient("Frozen berries", "100 g", "Frozen"),
  egg = ingredient("Egg, large", "1 large egg (50 g)", "Dairy & eggs", "Eggs"),
  toast = ingredient("Sourdough bread", "1 slice (40 g)", "Bakery", "Sourdough"),
  chicken = ingredient("Chicken breast, cooked", "100 g", "Meat & seafood", "Chicken breast", 1.3, nutrients(165, 31)),
  lentils = ingredient("Red lentils, dry", "100 g", "3", "Red lentils"),
  tomatoes = ingredient("Canned tomatoes", "100 g", "5"),
  rice = ingredient("Brown rice, cooked", "100 g", "3", "Brown rice", 0.4),
  carrots = ingredient("Carrots", "100 g", "Produce"),
  spinach = ingredient("Spinach", "100 g", "Produce"),
  lemon = ingredient("Lemon juice", "100 g", "Produce"),
  oil = ingredient("Olive oil", "100 g", "6"),
  dressing = ingredient("Lemon dressing", "2 Tbsp", "Made at home", "", null, nutrients(120, 0));

const jar = meal("Oat Jar", [
  [oats, 0.5],
  [milk, 1],
  [berries, 0.8],
]);
const eggs = meal("Eggs on Toast", [
  [egg, 2],
  [toast, 2],
]);
const chickenMeal = meal("Lemon Chicken", [
  [chicken, 1.5],
  [oil, 0.01],
]);
const dal = meal("Lentil Dal", [
  [lentils, 0.6],
  [tomatoes, 1],
]);
const riceMeal = meal("Brown Rice", [[rice, 1.5]]);
const greens = meal("Carrots & Spinach", [
  [carrots, 1],
  [spinach, 0.5],
]);
const dressed = meal("Lemon Dressing", [[dressing, 0.5]]);
// Lunch shares the chicken and rice with dinner, so Prep's meal filter has something to scale.
const bowl = meal("Chicken Rice Bowl", [
  [chicken, 1],
  [rice, 1.5],
]);
const sticks = meal("Carrot Sticks", [[carrots, 1]]);
// In no slot of the day, so no usual week eats it: its prep shows under "Not in a usual week", whatever meals are on.
const picnic = meal("Picnic Salad", [[carrots, 1.5]]);

const breakfast = slot("Breakfast", 1),
  lunch = slot("Lunch", 2),
  snack = slot("Snack", 3),
  dinner = slot("Dinner", 4);
option(lunch, bowl, 0);
option(snack, sticks, 0);
option(breakfast, jar, 0, 4);
option(breakfast, eggs, 0);
option(dinner, chickenMeal, 0);
option(dinner, dal, 0);
option(dinner, riceMeal, 1);
option(dinner, greens, 2);
option(dinner, dressed, 3);
for (const [part, name] of ["Main", "Starch", "Vegetable", "Sauce"].entries())
  db.prepare("INSERT INTO slot_part_names (slot_id, part, name) VALUES (?, ?, ?)").run(dinner, part, name);

// Kitchen tools: what the made-ahead things and the day's cooking use, one of them not owned yet.
const tool = (name: string, owned = true, note = "") => saveTool({ name, product: "", owned, note });
const oven = tool("Oven"),
  sheetPan = tool("Sheet pan"),
  thermometer = tool("Instant-read thermometer"),
  saucepan = tool("Saucepan with lid"),
  jars = tool("Pint jars"),
  containers = tool("Glass containers"),
  skillet = tool("Nonstick skillet"),
  scale = tool("Kitchen scale", false, "Suggested: portions are in grams.");

component({
  name: "Roast carrots",
  kind: "vegetable",
  method: "roast",
  ovenF: 425,
  minutes: 25,
  keepsDays: 4,
  ingredients: [{ ingredientId: carrots, qty: 1.5 }],
  meals: [{ mealId: picnic, servings: 1 }],
});
component({
  name: "Oat jars",
  kind: "starch",
  method: "fill_jars",
  perContainer: 1,
  container: "jar",
  keepsDays: 4,
  ingredients: [
    { ingredientId: oats, qty: 0.5 },
    { ingredientId: milk, qty: 1 },
    { ingredientId: berries, qty: 0.8 },
  ],
  meals: [{ mealId: jar, servings: 1 }],
  steps: ["In each jar: the oats, milk and berries. Stir and close.", "Fridge at least 8 hours. Keeps 4 days."],
  serve: "Eat cold from the jar.",
  toolIds: [jars, scale],
});
component({
  name: "Carrot sticks",
  kind: "vegetable",
  method: "fill_jars",
  perContainer: 1,
  container: "jar",
  keepsDays: 4,
  ingredients: [{ ingredientId: carrots, qty: 1 }],
  meals: [{ mealId: sticks, servings: 1 }],
  steps: ["Cut the carrots into sticks and stand them in jars with a splash of water."],
  toolIds: [jars],
});
component({
  name: "Lemon chicken",
  kind: "meat",
  method: "roast",
  ovenF: 425,
  minutes: 22,
  keepsDays: 4,
  ingredients: [{ ingredientId: chicken, qty: 1 }],
  meals: [
    { mealId: chickenMeal, servings: 1.5 },
    { mealId: bowl, servings: 1 },
  ],
  steps: [
    "Heat the oven to 425°F.",
    "Toss the chicken with oil, lemon zest and salt; spread it on the sheet pan with gaps between.",
    "Roast 20–22 min, until 165°F in the thickest piece. Rest 5 min.",
    "Weigh into glass containers, 150 g a dinner. Fridge 4 days.",
  ],
  serve: "Microwave covered, about 1 min, to 165°F.",
  toolIds: [oven, sheetPan, thermometer, containers, scale],
});
component({
  name: "Lentil dal",
  kind: "meat",
  method: "cook",
  scales: false,
  batchServings: 6,
  keepsDays: 4,
  freezes: true,
  minutes: 30,
  ingredients: [
    { ingredientId: lentils, qty: 0.6 },
    { ingredientId: tomatoes, qty: 1 },
  ],
  meals: [{ mealId: dal, servings: 1 }],
  steps: [
    "Rinse the lentils.",
    "Simmer with the tomatoes and 1 litre of water for 30 min, stirring now and then.",
    "Fridge what the next 4 days eat; freeze the rest in single servings.",
  ],
  serve: "Thaw overnight in the fridge; microwave 2 min, stir, 1 min more.",
  toolIds: [saucepan, containers],
});
component({
  name: "Brown rice",
  kind: "starch",
  method: "grain",
  keepsDays: 5,
  minutes: 40,
  ingredients: [{ ingredientId: rice, qty: 1 }],
  meals: [
    { mealId: riceMeal, servings: 1.5 },
    { mealId: bowl, servings: 1.5 },
  ],
  steps: ["Rinse the rice.", "Simmer covered, 1 part rice to 2 parts water, about 40 min.", "Rest 10 min covered, fluff, cool. Fridge 5 days."],
  serve: "Microwave with a splash of water, covered, 1 min. 150 g a dinner.",
  toolIds: [saucepan, containers],
});
component({
  name: "Lemon dressing",
  kind: "sauce",
  method: "shake_jar",
  scales: false,
  batchServings: 8,
  keepsDays: 14,
  makesIngredientId: dressing,
  ingredients: [
    { ingredientId: oil, qty: 0.18 },
    { ingredientId: lemon, qty: 0.09 },
  ],
  meals: [{ mealId: dressed, servings: 0.5 }],
  steps: ["Lemon juice and a pinch of salt in a pint jar; shake.", "Add the oil and shake hard 30 s, until creamy."],
  serve: "Shake, then 2 Tbsp a dinner.",
  toolIds: [jars],
});
// Made on the day, nothing ahead: eggs on toast and the vegetables.
setMealPrep(eggs, { freshMinutes: 6, freshNote: "Fry 2 eggs while the bread toasts.", toolIds: [skillet] });
setMealPrep(greens, { freshMinutes: 8, freshNote: "Steam the carrots 6 min, wilt the spinach on top for the last 2.", toolIds: [saucepan] });
// Recipes for three of the meals, so prep steps open them; oat jars and brown rice have none (their step is the how-to).
const recipe = (mealId: number, input: Record<string, unknown>) => {
  const parsed = parseRecipe(input);
  if ("error" in parsed) throw new Error(parsed.error);
  saveRecipe(parsed, mealId);
};
recipe(chickenMeal, {
  name: "Lemon Chicken",
  serves: "4",
  totalTime: "35 min",
  ingredients: [
    { text: "680 g chicken breast", buy: "chicken breast" },
    { text: "1 tbsp olive oil", buy: "olive oil" },
    { text: "1 lemon, zested", buy: "lemon" },
  ],
  sections: [
    {
      title: "Instructions",
      body: "- Heat the oven to 425°F.\n- Toss the chicken with oil, zest and salt.\n- Roast on a sheet pan for 20 to 22 minutes, until 165°F inside.\n  - Rest 5 minutes before slicing.",
    },
    { title: "Storage", body: "- Fridge, 4 days." },
  ],
});
recipe(dal, {
  name: "Lentil Dal",
  summary:
    "A thick, gently spiced red lentil dal: mostly hands-off, and better the next day. Goes with [[Brown Rice]].\n**serves 6 · ~15 min active · ~45 min total · stovetop, one pot · mild**",
  serves: "6",
  tags: ["dinner", "one-pot"],
  ingredients: [
    { group: "pot", text: "360 g red lentils — rinse until the water runs nearly clear, or the dal turns foamy", buy: "red lentils" },
    { group: "pot", text: "1 can (411 g, 14.5 oz) diced tomatoes, with their juice", buy: "canned tomatoes" },
    { group: "pot", text: "1 yellow onion (about 150 g), diced", buy: "onion" },
    { group: "pot", text: "3 cloves garlic, minced", buy: "garlic" },
    { group: "pot", text: "**1** L water, plus more if it gets thick", buy: "" },
    { group: "spices", text: "6 g salt (1 tsp)", buy: "salt" },
    { group: "spices", text: "3 g ground cumin (1 1/2 tsp)", buy: "cumin" },
    { group: "spices", text: "2 g turmeric (1 tsp)", buy: "turmeric" },
    { group: "to finish", text: "27 g olive oil (2 Tbsp)", buy: "olive oil" },
    { group: "to finish", text: "optional: juice of 1/2 lemon", buy: "lemon" },
  ],
  sections: [
    { title: "issues with last time", body: "- Stuck to the bottom in the last 10 minutes: stir more near the end." },
    { title: "timeline", body: "- **6:00** chop and rinse.\n- **6:15** simmer.\n- **6:45** finish and eat." },
    { title: "prep", body: "- Rinse the lentils.\n- Dice the onion and mince the garlic." },
    {
      title: "instructions",
      body: "- **1. Soften the onion.** Heat the oil in a heavy pot over medium **2 min**. Add the onion and a pinch of salt and stir now and then **6-8 min**, until soft and golden at the edges.\n- **2. Bloom the spices.** Add the garlic, cumin and turmeric and stir **30 seconds**, until it smells strong.\n- **3. Simmer.** Add the lentils, tomatoes and water. Bring to a boil, then lower the heat and simmer **30 min**, until the lentils have broken down and a spoon leaves a trail.\n  - Stir every 5 minutes near the end: it catches on the bottom.\n- **4. Finish.** Off the heat, stir in the lemon juice, taste and add salt.",
    },
    { title: "log", body: "- 2026-01-04: used 800 ml water, too thick." },
    { title: "troubleshooting", body: "- Too thick → water, 60 g (1/4 cup) at a time.\n- Flat → more salt first, then more lemon." },
    {
      title: "storage & reheating",
      body: "- Fridge up to **4 days**.\n- Freezer up to 3 months, in single servings.\n- Reheat with a splash of water, **2 min** in the microwave, stir, then 1 min more.",
    },
    { title: "notes", body: "- Split yellow peas work too, and take about twice as long." },
    { title: "sources", body: "- [An example recipe](https://example.com/dal)" },
  ],
});
recipe(dressed, {
  name: "Lemon Dressing",
  ingredients: [
    { text: "3 tbsp olive oil", buy: "olive oil" },
    { text: "1 tbsp lemon juice", buy: "lemon" },
  ],
  sections: [{ title: "Instructions", body: "- Shake in a jar until it looks evenly mixed." }],
});
// A meal cooked on the day with its own recipe, and a treat kept in the freezer that no meal of the day eats.
const fish = meal("Lemon Fish", [[lemon, 0.1]]);
option(dinner, fish, 0);
setMealPrep(fish, { freshMinutes: 20, freshNote: "Bake 12 to 14 min at 400°F, until it flakes.", toolIds: [oven] });
recipe(fish, {
  name: "Lemon Fish",
  serves: "1",
  ingredients: [
    { text: "1 fish fillet (about 180 g)", buy: "fish" },
    { text: "1/4 lemon", buy: "lemon" },
  ],
  sections: [{ title: "instructions", body: "- **1. Bake.** At 400°F for **12-14 min**, until it flakes with a fork." }],
});
const cookies = meal("Oat Cookies", [[oats, 0.2]]);
recipe(cookies, {
  name: "Oat Cookies",
  serves: "24",
  ingredients: [{ text: "200 g rolled oats", buy: "oats" }],
  sections: [{ title: "instructions", body: "- **1. Scoop and freeze.** Roll into balls and freeze **1-2 hr**, until hard." }],
});
component({
  name: "Oat cookie dough",
  kind: "other",
  method: "bake",
  scales: false,
  batchServings: 24,
  freezes: true,
  stocked: true,
  recipeId: cookies,
});
console.log("sample-seed: meals, base day, made-ahead components and recipes added");
