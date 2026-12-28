import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

// Own database file, so the real one is never touched. Made-up meals and tools only.
const FILE = "data/test-prep-guide.db";
process.env.CAULDRON_DB = FILE;
const { getDb } = await import("./db.ts");
const { listComponents, parseComponent, saveComponent } = await import("./components.ts");
const { parseTool, saveTool, removeTool, listTools } = await import("./equipment.ts");
const { prepGuide, parseMealPrep, setMealPrep, gramsPerServing } = await import("./prep-guide.ts");
const { prepWeek } = await import("./prep-week.ts");
const { getOnlyDay } = await import("./queries.ts");

test.after(() => {
  for (const ext of ["", "-wal", "-shm"]) rmSync(FILE + ext, { force: true });
});

const db = getDb();
const id = (sql: string, ...args: (string | number | null)[]) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const day = getOnlyDay().id;
const slot = (name: string, position: number) => id("INSERT INTO day_slots (day_id, name, position) VALUES (?, ?, ?)", day, name, position);
const ingredient = (name: string, serving = "100 g") => id("INSERT INTO ingredients (name, serving, status) VALUES (?, ?, 'approved')", name, serving);
const meal = (name: string, items: [number, number][]) => {
  const m = id("INSERT INTO meals (name, status) VALUES (?, 'approved')", name);
  for (const [ing, qty] of items) db.prepare("INSERT INTO meal_items (meal_id, ingredient_id, qty) VALUES (?, ?, ?)").run(m, ing, qty);
  return m;
};
const option = (s: number, m: number, part: number) => id("INSERT INTO slot_options (slot_id, meal_id, part) VALUES (?, ?, ?)", s, m, part);

// Lunch: a grain bowl (grain made ahead) or toast (made on the day) or soup (nothing said yet), one of three a day.
const grain = ingredient("Grain, cooked"),
  bread = ingredient("Bread", "1 slice (30 g)"),
  soupMix = ingredient("Soup mix");
const bowl = meal("Grain Bowl", [[grain, 1.5]]);
const toast = meal("Toast", [[bread, 2]]);
const soup = meal("Soup", [[soupMix, 1]]);
const lunch = slot("Lunch", 1);
option(lunch, bowl, 0);
option(lunch, toast, 0);
option(lunch, soup, 0);

const pot = saveTool(parseTool({ name: "Saucepan with lid", product: "Example 2 qt saucepan" }) as never);
const scale = saveTool(parseTool({ name: "Kitchen scale", owned: false, note: "weighs portions" }) as never);
const grainId = saveComponent(
  parseComponent({
    name: "Grain",
    kind: "starch",
    method: "grain",
    keepsDays: 5,
    ingredients: [{ ingredientId: grain, qty: 1 }],
    meals: [{ mealId: bowl, servings: 1.5 }],
    steps: ["Rinse it in a strainer.", "Simmer covered 15 minutes."],
    serve: "Eat cold or microwave 1 minute.",
    toolIds: [pot, scale],
  }) as never,
);

test("a tool is checked, saved, listed in order and removed", () => {
  assert.deepEqual(parseTool({}), { error: "A tool needs a name." });
  assert.ok("error" in parseTool({ name: "x", owned: "yes" }));
  assert.throws(() => saveTool({ name: "kitchen SCALE", product: "", owned: true, note: "" }), /already a tool/);
  const extra = saveTool({ name: "Ladle", product: "", owned: true, note: "" });
  assert.deepEqual(
    listTools().map((t) => t.name),
    ["Saucepan with lid", "Kitchen scale", "Ladle"],
  );
  assert.equal(removeTool(extra), true);
});

test("a component keeps its steps, how it's served and its tools; left out, they stay as stored", () => {
  const c = listComponents().find((x) => x.id === grainId)!;
  assert.deepEqual(c.steps, ["Rinse it in a strainer.", "Simmer covered 15 minutes."]);
  assert.equal(c.serve, "Eat cold or microwave 1 minute.");
  assert.deepEqual(
    c.tools.map((t) => [t.name, t.owned]),
    [
      ["Saucepan with lid", true],
      ["Kitchen scale", false],
    ],
  );
  saveComponent(
    parseComponent({
      name: "Grain",
      kind: "starch",
      method: "grain",
      keepsDays: 5,
      ingredients: [{ ingredientId: grain, qty: 1 }],
      meals: [{ mealId: bowl, servings: 1.5 }],
    }) as never,
    grainId,
  );
  assert.equal(listComponents().find((x) => x.id === grainId)!.steps.length, 2);
  assert.ok("error" in parseComponent({ name: "G", kind: "starch", method: "grain", steps: [""] }));
  assert.ok("error" in parseComponent({ name: "G", kind: "starch", method: "grain", toolIds: [9999] }));
});

test("the week's prep steps carry the written steps and tools", () => {
  const task = prepWeek(new Date(2026, 0, 4, 9)).days[0].tasks.find((t) => t.componentId === grainId)!;
  assert.deepEqual(task.steps, ["Rinse it in a strainer.", "Simmer covered 15 minutes."]);
  assert.equal(task.tools.length, 2);
});

test("every option is either made ahead for, made on the day, or listed as missing", () => {
  let guide = prepGuide();
  const meals = guide.slots[0].meals;
  assert.deepEqual(
    meals.map((m) => [m.name, m.status]),
    [
      ["Grain Bowl", "ahead"],
      ["Toast", "missing"],
      ["Soup", "missing"],
    ],
  );
  // 1.5 servings of a 100 g serving go into one bowl.
  assert.equal(meals[0].ahead[0].portion, "150 g");
  assert.equal(meals[0].timesPerWeek, 2.3);
  assert.deepEqual(guide.missing, ["Toast", "Soup"]);

  assert.ok("error" in parseMealPrep({ freshMinutes: -1 }));
  setMealPrep(toast, parseMealPrep({ freshMinutes: 4, freshNote: "Toast two slices.", toolIds: [] }) as never);
  guide = prepGuide();
  assert.deepEqual(guide.slots[0].meals[1].fresh, { minutes: 4, note: "Toast two slices." });
  assert.deepEqual(guide.missing, ["Soup"]);
  assert.throws(() => setMealPrep(99999, {}), /No meal/);
});

test("each thing made ahead says how much, where it keeps, how often, and the tools not owned", () => {
  const guide = prepGuide();
  const g = guide.components.find((c) => c.id === grainId)!;
  // 3.5 servings a week (1.5 per bowl, 2.3 bowls): keeps 5 days, so half a week's is made each time (4 of 7 days).
  assert.match(g.batch, /^3\.5 servings a week, about 350 g \(~12 oz\): keep about 2 servings prepped for half a week$/);
  assert.equal(g.when, "Every half week");
  assert.equal(g.store, "Fridge, 5 days; doesn't freeze");
  assert.deepEqual(g.meals, [{ mealId: bowl, name: "Grain Bowl", portion: "150 g" }]);
  assert.deepEqual(guide.notOwned, ["Kitchen scale"]);
  assert.deepEqual(guide.tools.find((t) => t.name === "Kitchen scale")!.usedBy, ["Grain"]);
  // A tool not owned yet counts even before anything uses it.
  const keepers = saveTool(parseTool({ name: "Produce keepers", owned: false }) as never);
  assert.deepEqual(prepGuide().notOwned, ["Kitchen scale", "Produce keepers"]);
  removeTool(keepers);
  assert.equal(gramsPerServing({ ingredients: [], method: "grain" }), null);
});

test("the guide leaves out the meals turned off, keeping what no usual meal eats", () => {
  const spare = saveComponent(parseComponent({ name: "Spare sauce", kind: "sauce", method: "shake_jar", ingredients: [{ ingredientId: grain, qty: 1 }] }) as never);
  const names = (g: ReturnType<typeof prepGuide>) => g.components.map((c) => c.id);
  assert.deepEqual(names(prepGuide()), [grainId, spare]);
  const none = prepGuide(undefined, ["Lunch"]);
  assert.deepEqual(none.slots, []);
  assert.deepEqual(names(none), [spare]);
  assert.deepEqual(none.missing, []);
  assert.equal(none.tools.length, prepGuide().tools.length, "the kitchen's tools are all still there");
  assert.deepEqual(prepGuide(undefined, ["Elevenses"]), prepGuide());
});
