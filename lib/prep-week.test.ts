import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

// Own database file, so the real one is never touched. Made-up meals only.
const FILE = "data/test-prep-week.db";
process.env.CAULDRON_DB = FILE;
const { getDb } = await import("./db.ts");
const { listComponents, parseComponent, saveComponent, stepText, checkComponent } = await import("./components.ts");
const { dayString, parsePrepDone, planWeek, prepWeek, setPrepDone, sundayOf, usedInLine } = await import("./prep-week.ts");
const { getOnlyDay } = await import("./queries.ts");
const { setTimesPerWeek, timesByMeal } = await import("./week.ts");

test.after(() => {
  for (const ext of ["", "-wal", "-shm"]) rmSync(FILE + ext, { force: true });
});

const db = getDb();
const id = (sql: string, ...args: (string | number | null)[]) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const day = getOnlyDay().id;
const slot = (name: string, position: number) => id("INSERT INTO day_slots (day_id, name, position) VALUES (?, ?, ?)", day, name, position);
const ingredient = (name: string, serving = "100 g", extra: { shop?: string; rawPerCooked?: number } = {}) =>
  id("INSERT INTO ingredients (name, serving, status, shop_name, raw_per_cooked) VALUES (?, ?, 'approved', ?, ?)", name, serving, extra.shop ?? "", extra.rawPerCooked ?? null);
const meal = (name: string, items: [number, number][]) => {
  const m = id("INSERT INTO meals (name, status) VALUES (?, 'approved')", name);
  for (const [ing, qty] of items) db.prepare("INSERT INTO meal_items (meal_id, ingredient_id, qty) VALUES (?, ?, ?)").run(m, ing, qty);
  return m;
};
const option = (s: number, m: number, part: number) => id("INSERT INTO slot_options (slot_id, meal_id, part) VALUES (?, ?, ?)", s, m, part);

// Breakfast: porridge jars or toast (one of 2). Dinner: roast fish or stew (one of 2), with herb dressing on top.
const oats = ingredient("Rolled oats, dry", "100 g", { shop: "Rolled oats" }),
  milk = ingredient("Oat drink", "1 cup (240 ml)"),
  bread = ingredient("Bread", "1 slice (30 g)"),
  fish = ingredient("White fish, cooked", "100 g", { shop: "White fish fillets", rawPerCooked: 1.25 }),
  beans = ingredient("Beans, canned"),
  stock = ingredient("Vegetable stock"),
  dressing = ingredient("Herb dressing", "2 Tbsp"),
  oil = ingredient("Olive oil"),
  vinegar = ingredient("Vinegar", "1 tbsp (15 g)");
const porridge = meal("Porridge Jar", [
  [oats, 0.6],
  [milk, 1],
]);
const toast = meal("Toast", [[bread, 2]]);
const roast = meal("Roast Fish", [
  [fish, 1.5],
  [oil, 0.02],
]);
const stewMeal = meal("Bean Stew", [
  [beans, 2],
  [stock, 2.5],
]);
const herb = meal("Herb Dressing", [[dressing, 0.5]]);
const breakfast = slot("Breakfast", 1),
  dinner = slot("Dinner", 2);
const porridgeOption = option(breakfast, porridge, 0);
option(breakfast, toast, 0);
option(dinner, roast, 0);
const stewOption = option(dinner, stewMeal, 0);
option(dinner, herb, 1);

const component = (input: Record<string, unknown>) => {
  const parsed = parseComponent(input);
  if ("error" in parsed) throw new Error(parsed.error);
  return saveComponent(parsed);
};
const jars = component({
  name: "Porridge jars",
  kind: "starch",
  method: "fill_jars",
  perContainer: 1,
  container: "jar",
  keepsDays: 4,
  ingredients: [
    { ingredientId: oats, qty: 0.6 },
    { ingredientId: milk, qty: 1 },
  ],
  meals: [{ mealId: porridge, servings: 1 }],
});
const fishTray = component({
  name: "Roast fish",
  kind: "meat",
  method: "roast",
  ovenF: 425,
  minutes: 12,
  keepsDays: 3,
  ingredients: [{ ingredientId: fish, qty: 1 }],
  meals: [{ mealId: roast, servings: 1.5 }],
});
const stew = component({
  name: "Bean stew",
  kind: "meat",
  method: "cook",
  scales: false,
  batchServings: 6,
  keepsDays: 4,
  freezes: true,
  ingredients: [
    { ingredientId: beans, qty: 2 },
    { ingredientId: stock, qty: 2.5 },
  ],
  meals: [{ mealId: stewMeal, servings: 1 }],
});
const dressingJar = component({
  name: "Herb dressing",
  kind: "sauce",
  method: "shake_jar",
  scales: false,
  batchServings: 8,
  keepsDays: 14,
  makesIngredientId: dressing,
  ingredients: [
    { ingredientId: oil, qty: 0.18 },
    { ingredientId: vinegar, qty: 1 },
  ],
  meals: [{ mealId: herb, servings: 0.5 }],
});

const sunday = new Date(2026, 10, 29);
const byId = (cid: number) => listComponents().find((c) => c.id === cid)!;
const tasksOf = (days: ReturnType<typeof planWeek>, label: string) => days.find((d) => d.label === label)!.tasks;

test("the week's Sunday is found from any day, in local time", () => {
  assert.equal(dayString(sundayOf(new Date(2026, 11, 5, 23, 30))), "2026-11-29");
  assert.equal(dayString(sundayOf(new Date(2026, 11, 6, 0, 5))), "2026-12-06");
});

test("servings a week come from times a week × servings per meal, summed over the meals", () => {
  // No times set: each of a part's options gets an equal share of 7 days.
  assert.equal(byId(jars).perWeek, 3.5);
  assert.equal(byId(fishTray).perWeek, 3.5 * 1.5);
  assert.equal(byId(dressingJar).perWeek, 7 * 0.5);
  setTimesPerWeek(porridgeOption, 5);
  assert.equal(timesByMeal(getOnlyDay().slots).get(toast), 2, "the other option gets what's left");
  assert.equal(byId(jars).perWeek, 5);
  setTimesPerWeek(porridgeOption, null);
});

test("a make step says the literal action with amounts, from the method and ingredient rows", () => {
  const sun = tasksOf(planWeek(listComponents(), sunday), "Sunday");
  const porridgeTask = sun.find((t) => t.componentId === jars)!;
  // 3.5 a week × 3 days / 7 = 1.5 → 2 whole servings, one jar each: 2 × 60 g oats, 2 × 240 ml oat drink.
  assert.equal(porridgeTask.servings, 2);
  assert.equal(porridgeTask.containers, 2);
  assert.equal(porridgeTask.text, "Divide 120 g Rolled oats and 480 ml (2 cups) Oat drink between 2 jars (1 serving each), stir each one, close and refrigerate.");
  assert.deepEqual(porridgeTask.amounts, ["120 g Rolled oats", "480 ml (2 cups) Oat drink"]);
  // One jar is "put in a jar", not "divide between 1 jar".
  assert.equal(stepText(byId(jars), 1), "Put 60 g Rolled oats and 240 ml (1 cup) Oat drink in a jar, stir, close and refrigerate.");
  // A single ingredient (cut celery, chopped nuts) has nothing to stir.
  const oatsOnly = { ...byId(jars), ingredients: byId(jars).ingredients.slice(0, 1), container: "container" as const };
  assert.equal(stepText(oatsOnly, 1), "Put 60 g Rolled oats in a container, close and refrigerate.");
  // Fish is counted cooked; the step gives the raw weight to buy and handle. 5.25 × 3/7 = 2.25 → 3 servings of 100 g.
  const fishTask = sun.find((t) => t.componentId === fishTray)!;
  assert.equal(fishTask.text, "Spread 375 g White fish fillets, uncooked (about 300 g cooked) on a sheet pan and roast at 425°F for about 12 minutes.");
  const shake = stepText(byId(dressingJar), 8);
  assert.equal(shake, "Put 145 g Olive oil and 120 g Vinegar in a clean jar, close the lid tightly and shake hard for about 10 seconds, until it looks evenly mixed.");
});

test("every step traces to the meals that use it, with times a week", () => {
  const days = planWeek(listComponents(), sunday);
  for (const task of days.flatMap((d) => d.tasks)) {
    assert.ok(task.forMeals.length > 0, `${task.name} is for some meal`);
    for (const m of task.forMeals) {
      const link = db.prepare("SELECT 1 FROM meal_components WHERE meal_id = ? AND component_id = ?").get(m.mealId, task.componentId);
      assert.ok(link, `${task.name} → ${m.name} is a stored link`);
    }
  }
  const fishTask = tasksOf(days, "Sunday").find((t) => t.componentId === fishTray)!;
  assert.equal(fishTask.forText, "For Roast Fish (Dinner, 3.5 times a week, 1.5 servings each): 5.3 servings a week.");
  assert.equal(fishTask.usedIn, "Roast Fish", "only the meals eaten in a usual week");
});

test("a thaw step comes only from a batch recorded in the freezer, never an assumed one", () => {
  // Stew: 6 servings, eaten 3.5 a week, keeps 4, freezes. Sunday's days eat 2 (3.5 × 3/7 = 1.5 → 2), Wednesday's 2.
  const weekA = () => planWeek(listComponents(), sunday);
  const weekB = () => planWeek(listComponents(), new Date(2026, 11, 6));
  const steps = (days: ReturnType<typeof planWeek>) =>
    days.flatMap((d) => d.tasks.filter((t) => t.componentId === stew).map((t) => `${d.label} ${t.action} ${t.servings}${t.frozen ? ` (freeze ${t.frozen})` : ""}`));
  // Nothing recorded: no thaw and no date anywhere; each prep day makes a batch.
  assert.deepEqual(steps(weekA()), ["Sunday make 6 (freeze 4)", "Wednesday make 6 (freeze 4)"]);
  assert.ok(
    !weekA()
      .flatMap((d) => d.tasks)
      .some((t) => t.componentId === stew && /froze|made on/.test(t.text)),
  );
  const made = weekA()[0].tasks.find((t) => t.componentId === stew)!;
  assert.equal(made.note, "Keep 2 servings in the fridge and freeze the other 4 in single-serving containers.");

  // Ticking Sunday's make records the batch (the step's own day, the servings it freezes), and Wednesday thaws from it.
  setPrepDone("2026-11-29", made.key, true);
  assert.deepEqual(
    db
      .prepare("SELECT made_on, servings FROM freezer_batches WHERE component_id = ?")
      .all(stew)
      .map((r) => ({ ...r })),
    [{ made_on: "2026-11-29", servings: 4 }],
  );
  assert.deepEqual(steps(weekA()), ["Sunday make 6 (freeze 4)", "Wednesday thaw 2"]);
  const thaw = weekA()[1].tasks.find((t) => t.componentId === stew)!;
  assert.equal(thaw.text, "Move 2 servings of Bean stew from the freezer to the fridge, to thaw for Wed–Sat. It's from the batch you froze on Sunday, Nov 29.");

  // Ticking the thaw takes 2 out; next week's Sunday thaws the 2 left, and its Wednesday makes a new batch.
  setPrepDone("2026-11-29", thaw.key, true);
  assert.deepEqual(steps(weekB()), ["Sunday thaw 2", "Wednesday make 6 (freeze 4)"]);
  // Ticks don't change the week they're in: the ticked steps stay as they were.
  assert.deepEqual(steps(weekA()), ["Sunday make 6 (freeze 4)", "Wednesday thaw 2"]);

  // A batch some of which was thawed can't be unmade until that thaw is taken back; then both undo cleanly.
  assert.throws(() => setPrepDone("2026-11-29", made.key, false), /thawed/);
  setPrepDone("2026-11-29", thaw.key, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM freezer_draws").get()!.n, 0);
  setPrepDone("2026-11-29", made.key, false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM freezer_batches").get()!.n, 0);
  assert.deepEqual(steps(weekA()), ["Sunday make 6 (freeze 4)", "Wednesday make 6 (freeze 4)"]);

  // The store refuses a batch with no servings or a made-up date shape.
  assert.throws(() => db.prepare("INSERT INTO freezer_batches (component_id, made_on, servings, week, key) VALUES (?, 'last week', 4, 'w', 'k')").run(stew));
  assert.throws(() => db.prepare("INSERT INTO freezer_batches (component_id, made_on, servings, week, key) VALUES (?, '2026-11-29', 0, 'w', 'k')").run(stew));

  // Eaten 0 times a week: no make and no thaw at all.
  setTimesPerWeek(stewOption, 0);
  const none = [...weekA(), ...weekB()].flatMap((d) => d.tasks);
  assert.ok(!none.some((t) => t.componentId === stew));
  setTimesPerWeek(stewOption, null);
});

test("prep is grouped by the kind stored on each component", () => {
  const sun = planWeek(listComponents(), sunday)[0];
  assert.deepEqual(
    sun.groups.map((g) => g.title),
    ["Meats", "Starches", "Sauces"].filter((t) => sun.tasks.some((task) => ({ Meats: "meat", Starches: "starch", Sauces: "sauce" })[t] === task.group)),
  );
  for (const g of sun.groups) for (const t of g.tasks) assert.equal(t.group, g.kind);
});

test("a component that disagrees with its meal says so", () => {
  const c = byId(fishTray);
  assert.deepEqual(c.problems, []);
  assert.deepEqual(checkComponent({ ...c, meals: [{ ...c.meals[0], servings: 2 }] }), ["Roast Fish lists less White fish, cooked than its 2 servings of Roast fish hold."]);
  assert.deepEqual(checkComponent({ ...byId(dressingJar), meals: [{ ...byId(dressingJar).meals[0], servings: 1 }] }), [
    "Herb Dressing lists 0.5 servings of what Herb dressing makes, but is linked to 1.",
  ]);
});

test("the store refuses what the model doesn't allow", () => {
  assert.throws(() => db.prepare("INSERT INTO components (name, kind, method) VALUES ('x', 'dessert', 'roast')").run());
  assert.throws(() => db.prepare("INSERT INTO components (name, kind, method, scales) VALUES ('y', 'meat', 'roast', 0)").run(), /CHECK/);
  assert.throws(() => db.prepare("INSERT INTO component_ingredients (component_id, ingredient_id, qty) VALUES (?, ?, 0)").run(jars, bread), /CHECK/);
  assert.throws(() => db.prepare("UPDATE slot_options SET times_per_week = 30 WHERE id = ?").run(porridgeOption), /CHECK/);
  assert.match((parseComponent({ name: "z", kind: "meat", method: "roast", scales: false }) as { error: string }).error, /batchServings/);
});

test("a tick is saved per week and read back", () => {
  // This week's Monday (next prep days: Wednesday, then next Sunday). Not a fixed date: saving a tick drops the ticks
  // of weeks before last week by the real clock, so a tick in a week long past is gone as soon as it's saved.
  const now = sundayOf(new Date());
  now.setDate(now.getDate() + 1);
  const week = prepWeek(now);
  assert.deepEqual(
    week.days.map((d) => d.label),
    ["Wednesday", "Sunday"],
  );
  const task = week.days[0].tasks[0];
  setPrepDone(week.days[0].week, task.key, true);
  assert.equal(prepWeek(now).days[0].tasks.find((t) => t.key === task.key)!.done, true);
  assert.deepEqual(parsePrepDone({ week: "2026-11-29", key: "make:c1:Sunday", done: true }), { week: "2026-11-29", keys: ["make:c1:Sunday"], done: true });
  assert.ok("error" in parsePrepDone({ week: "soon", key: "x", done: true }));
});

// A recipe is the cooking half of a meal: a meal "has a recipe" when it has ingredient lines or sections.
const giveRecipe = (mealId: number) => db.prepare("INSERT INTO meal_sections (meal_id, position, title, body) VALUES (?, 0, 'Instructions', '- Cook it.')").run(mealId);

test("a prep step links to the recipe that holds its method, through stored links only", () => {
  giveRecipe(roast);
  const sun = tasksOf(planWeek(listComponents(), sunday), "Sunday");
  // In one meal, and that meal has a recipe: the step opens it.
  const fishTask = sun.find((t) => t.componentId === fishTray)!;
  assert.equal(fishTask.recipeId, roast);
  assert.equal(fishTask.recipeName, "Roast Fish");
  assert.equal(fishTask.short, "Make 3 servings");
  // No recipe anywhere: no link, and the step's own words are the how-to.
  const porridgeTask = sun.find((t) => t.componentId === jars)!;
  assert.equal(porridgeTask.recipeId, null);
  assert.equal(porridgeTask.short, "Make 2 servings · 2 jars");
  assert.match(porridgeTask.text, /^Divide /);
  // A meal named like the component is not a link: only meal_components and recipe_meal_id are.
  const lookalike = meal("Porridge jars", []);
  giveRecipe(lookalike);
  assert.equal(byId(jars).recipe, null);
});

test("a component in two meals opens the recipe set for it, or the only one of its meals with a recipe", () => {
  const grain = ingredient("Grain");
  const bowl = meal("Grain Bowl", [[grain, 1]]),
    salad = meal("Grain Salad", [[grain, 1]]),
    howTo = meal("Pot of Grain", []);
  const shared = component({ name: "Pot of grain", kind: "starch", method: "grain", ingredients: [{ ingredientId: grain, qty: 1 }], meals: [{ mealId: bowl }, { mealId: salad }] });
  assert.equal(byId(shared).recipe, null, "neither meal has a recipe");
  giveRecipe(bowl);
  assert.deepEqual(byId(shared).recipe, { mealId: bowl, name: "Grain Bowl" }, "only one of them has a recipe");
  giveRecipe(salad);
  assert.equal(byId(shared).recipe, null, "both have one and none is set: no guess");
  giveRecipe(howTo);
  const input = parseComponent({ ...byId(shared), ingredients: [{ ingredientId: grain, qty: 1 }], meals: [{ mealId: bowl }, { mealId: salad }], recipeId: howTo });
  if ("error" in input) throw new Error(input.error);
  saveComponent(input, shared);
  assert.deepEqual(byId(shared).recipe, { mealId: howTo, name: "Pot of Grain" }, "set by hand, even to a meal it isn't in");
  // Saving without recipeId keeps it; null clears it.
  const { recipeId: _r, ...without } = input;
  saveComponent(without, shared);
  assert.equal(byId(shared).recipeId, howTo);
  saveComponent({ ...input, recipeId: null }, shared);
  assert.equal(byId(shared).recipeId, null);
  // Deleting the recipe's meal drops the link, not the component.
  saveComponent(input, shared);
  db.prepare("DELETE FROM meals WHERE id = ?").run(howTo);
  assert.equal(byId(shared).recipeId, null);
  assert.ok("error" in parseComponent({ name: "x", kind: "starch", method: "grain", recipeId: "Pot of Grain" }));
  assert.throws(() => saveComponent({ ...input, recipeId: 999_999 }, shared), /No meal/);
});

test("a prep row names the meals it's used in on one line, cut after two", () => {
  assert.equal(usedInLine([]), "");
  assert.equal(usedInLine(["Wraps"]), "Wraps");
  assert.equal(usedInLine(["Wraps", "Tacos"]), "Wraps and Tacos");
  assert.equal(usedInLine(["Wraps", "Tacos", "Salad"]), "Wraps, Tacos and 1 more");
  assert.equal(usedInLine(["Wraps", "Tacos", "Salad", "Soup"]), "Wraps, Tacos and 2 more");
});

test("what's made ahead but has no task on the coming prep days is listed as unscheduled, so all prep can be shown", () => {
  // Pickles go with a meal that's in no slot of the day, so no usual week eats them.
  const picnic = meal("Picnic Plate", [[vinegar, 1]]);
  const pickles = component({
    name: "Pickles",
    kind: "other",
    method: "shake_jar",
    keepsDays: 30,
    ingredients: [{ ingredientId: vinegar, qty: 1 }],
    meals: [{ mealId: picnic, servings: 1 }],
  });
  const week = prepWeek(sunday);
  const scheduled = new Set(week.days.flatMap((d) => d.tasks.map((t) => t.componentId)));
  const unscheduled = week.unscheduled.map((t) => t.componentId);
  assert.ok(unscheduled.includes(pickles));
  assert.ok(
    unscheduled.every((c) => !scheduled.has(c)),
    "never both",
  );
  assert.deepEqual(
    [...scheduled, ...unscheduled].toSorted(),
    listComponents()
      .map((c) => c.id)
      .toSorted(),
    "every component is in the list once",
  );
  const row = week.unscheduled.find((t) => t.componentId === pickles)!;
  assert.equal(row.key, `none:c${pickles}`);
  assert.equal(row.short, "Not in a usual week");
  assert.equal(row.usedIn, "Picnic Plate", "the meal it's linked to, though no usual week eats it");
  assert.equal(row.forText, "");
  assert.match(row.text, /Vinegar/);
});
