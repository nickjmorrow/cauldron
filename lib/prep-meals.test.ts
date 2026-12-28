import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

// Which meals to prep for: the plan narrowed to some of the day's slots. Own database file; made-up meals only.
const FILE = "data/test-prep-meals.db";
process.env.CAULDRON_DB = FILE;
const { getDb } = await import("./db.ts");
const { parseComponent, saveComponent } = await import("./components.ts");
const { prepWeek, setPrepDone } = await import("./prep-week.ts");
const { getOnlyDay } = await import("./queries.ts");
const prepRoute = await import("../app/api/prep/week/route.ts");

test.after(() => {
  for (const ext of ["", "-wal", "-shm"]) rmSync(FILE + ext, { force: true });
});

const db = getDb();
const id = (sql: string, ...args: (string | number | null)[]) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const day = getOnlyDay().id;
const slot = (name: string, position: number) => id("INSERT INTO day_slots (day_id, name, position) VALUES (?, ?, ?)", day, name, position);
const ingredient = (name: string) => id("INSERT INTO ingredients (name, serving, status) VALUES (?, '100 g', 'approved')", name);
const oats = ingredient("Rolled oats"),
  chicken = ingredient("Chicken"),
  beans = ingredient("Beans"),
  dip = ingredient("Bean dip");
const meal = (name: string, items: [number, number][]) => {
  const m = id("INSERT INTO meals (name, status) VALUES (?, 'approved')", name);
  for (const [ing, qty] of items) db.prepare("INSERT INTO meal_items (meal_id, ingredient_id, qty) VALUES (?, ?, ?)").run(m, ing, qty);
  return m;
};
const option = (s: number, m: number, part: number) => db.prepare("INSERT INTO slot_options (slot_id, meal_id, part) VALUES (?, ?, ?)").run(s, m, part);

// Every meal is alone in its part, so each is eaten 7 times a week. The dip plate is at both Lunch and Snack.
const porridge = meal("Porridge", [[oats, 1]]),
  wrap = meal("Chicken Wrap", [[chicken, 1]]),
  roast = meal("Roast Chicken", [[chicken, 1.5]]),
  cup = meal("Stew Cup", [[beans, 1]]),
  bowl = meal("Stew Bowl", [[beans, 1]]),
  plate = meal("Dip Plate", [[dip, 1]]);
const breakfast = slot("Breakfast", 1),
  lunch = slot("Lunch", 2),
  snack = slot("Snack", 3),
  dinner = slot("Dinner", 4);
option(breakfast, porridge, 0);
option(lunch, wrap, 0);
option(lunch, cup, 1);
option(lunch, plate, 2);
option(snack, plate, 0);
option(dinner, roast, 0);
option(dinner, bowl, 1);

const component = (input: Record<string, unknown>) => {
  const parsed = parseComponent(input);
  if ("error" in parsed) throw new Error(parsed.error);
  return saveComponent(parsed);
};
const oatJars = component({
  name: "Oat jars",
  kind: "starch",
  method: "fill_jars",
  perContainer: 1,
  container: "jar",
  keepsDays: 4,
  ingredients: [{ ingredientId: oats, qty: 1 }],
  meals: [{ mealId: porridge, servings: 1 }],
});
const tray = component({
  name: "Chicken tray",
  kind: "meat",
  method: "roast",
  keepsDays: 4,
  ingredients: [{ ingredientId: chicken, qty: 1 }],
  meals: [
    { mealId: wrap, servings: 1 },
    { mealId: roast, servings: 1.5 },
  ],
});
const stew = component({
  name: "Stew",
  kind: "other",
  method: "cook",
  scales: false,
  batchServings: 20,
  keepsDays: 4,
  freezes: true,
  ingredients: [{ ingredientId: beans, qty: 1 }],
  meals: [
    { mealId: cup, servings: 1 },
    { mealId: bowl, servings: 1 },
  ],
});
const dipTub = component({
  name: "Dip tub",
  kind: "sauce",
  method: "cook",
  keepsDays: 4,
  ingredients: [{ ingredientId: dip, qty: 1 }],
  meals: [{ mealId: plate, servings: 1 }],
});

// A Sunday, so both prep days are this week's.
const NOW = new Date(2027, 0, 3);
const ALL = ["Breakfast", "Lunch", "Snack", "Dinner"];
const only = (...names: string[]) => ALL.filter((n) => !names.includes(n));
const week = (skip: string[] = []) => prepWeek(NOW, undefined, skip);
const task = (skip: string[], label: string, componentId: number) =>
  week(skip)
    .days.find((d) => d.label === label)!
    .tasks.find((t) => t.componentId === componentId);

test("the week lists the day's meals to pick from, in order", () => {
  assert.deepEqual(week().slots, ALL);
  assert.deepEqual(week(["Lunch"]).slots, ALL);
});

test("with every meal picked nothing changes, and a name that's no meal is ignored", () => {
  assert.deepEqual(week([]), prepWeek(NOW));
  assert.deepEqual(week(["Elevenses"]), prepWeek(NOW));
  assert.equal(task([], "Sunday", tray)!.servings, 10, "17.5 a week × 4 / 7, on either day");
  assert.equal(task([], "Sunday", tray)!.allShort, undefined);
});

test("something only one meal uses goes with that meal, and is unchanged without the others", () => {
  assert.equal(task(["Breakfast"], "Sunday", oatJars), undefined);
  assert.deepEqual(task(only("Breakfast"), "Sunday", oatJars), task([], "Sunday", oatJars));
  assert.deepEqual(
    week(only("Breakfast")).days[0].tasks.map((t) => t.componentId),
    [oatJars],
  );
  assert.deepEqual(
    week(only("Breakfast")).days[0].groups.map((g) => g.kind),
    ["starch"],
    "no empty kinds",
  );
});

test("something shared is scaled to the meals picked, names only them, and still says the whole step", () => {
  const dinnerOnly = task(only("Dinner"), "Sunday", tray)!;
  assert.equal(dinnerOnly.servings, 6);
  assert.equal(dinnerOnly.short, "Make 6 servings");
  assert.match(dinnerOnly.text, /600 g .*Chicken/);
  assert.equal(dinnerOnly.amounts.length, 1);
  assert.equal(dinnerOnly.usedIn, "Roast Chicken");
  assert.deepEqual(
    dinnerOnly.forMeals.map((m) => m.name),
    ["Roast Chicken"],
  );
  assert.equal(dinnerOnly.forText, "For Roast Chicken (Dinner, 7 times a week, 1.5 servings each): 10.5 servings a week.");
  assert.equal(dinnerOnly.allShort, "Make 10 servings");
  assert.equal(dinnerOnly.key, task([], "Sunday", tray)!.key);
  assert.equal(task(only("Lunch"), "Wednesday", tray)!.servings, 4);
});

test("a meal eaten at two slots counts only the picked one", () => {
  assert.equal(task([], "Sunday", dipTub)!.servings, 8);
  const snackOnly = task(only("Snack"), "Sunday", dipTub)!;
  assert.equal(snackOnly.servings, 4);
  assert.equal(snackOnly.forText, "For Dip Plate (Snack, 7 times a week): 7 servings a week.");
});

test("with no meal picked there's nothing to prep", () => {
  const none = week(ALL);
  assert.deepEqual(
    none.days.map((d) => [d.tasks, d.groups]),
    [
      [[], []],
      [[], []],
    ],
  );
  assert.deepEqual(none.unscheduled, []);
});

test("a fixed batch stays a whole batch", () => {
  const sunday = task(only("Dinner"), "Sunday", stew)!;
  assert.equal(sunday.servings, 20);
  assert.equal(sunday.short, task([], "Sunday", stew)!.short);
  assert.equal(sunday.allShort, undefined);
  assert.equal(sunday.usedIn, "Stew Bowl");
});

test("ticking a narrowed step ticks the whole of it", () => {
  setPrepDone("2027-01-03", `make:c${stew}:Sunday`, true);
  const thaw = task(only("Dinner"), "Wednesday", stew)!;
  assert.equal(thaw.short, "Take 4 servings out of the freezer");
  assert.equal(thaw.allShort, "Take 8 servings out of the freezer");
  assert.equal(thaw.servings, 4);
  assert.equal(thaw.done, false);
  setPrepDone(thaw.key.startsWith("thaw") ? "2027-01-03" : "", thaw.key, true);
  assert.equal((db.prepare("SELECT SUM(servings) AS n FROM freezer_draws WHERE key = ?").get(thaw.key) as { n: number }).n, 8, "the draw is the whole step's");
  assert.equal(task(only("Dinner"), "Wednesday", stew)!.done, true);
});

test("the API narrows the week by the meals in ?skip=, on reading and ticking", async () => {
  const url = "http://test/api/prep/week?skip=Breakfast&skip=Lunch&skip=Snack";
  const names = (w: { days: { tasks: { name: string }[] }[] }) => new Set(w.days.flatMap((d) => d.tasks.map((t) => t.name)));
  const got = await (await prepRoute.GET(new Request(url))).json();
  assert.deepEqual(names(got), new Set(["Chicken tray", "Stew"]));
  const body = JSON.stringify({ week: got.days[0].week, key: got.days[0].tasks[0].key, done: false });
  const put = await prepRoute.PUT(new Request(url, { method: "PUT", body }), undefined);
  assert.deepEqual(names(await put.json()), new Set(["Chicken tray", "Stew"]));
});
