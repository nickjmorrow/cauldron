import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

// The one Prep list: each thing made ahead once, with how much to have prepped at a time for half a week. Own database
// file; made-up meals only.
const FILE = "data/test-prep-standing.db";
process.env.CAULDRON_DB = FILE;
const { getDb } = await import("./db.ts");
const { parseComponent, saveComponent } = await import("./components.ts");
const { parsePrepDone, prepWeek, setPrepDone, sundayOf } = await import("./prep-week.ts");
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
const meal = (name: string, items: number[]) => {
  const m = id("INSERT INTO meals (name, status) VALUES (?, 'approved')", name);
  for (const ing of items) db.prepare("INSERT INTO meal_items (meal_id, ingredient_id, qty) VALUES (?, ?, 1)").run(m, ing);
  return m;
};
const option = (s: number, m: number, part: number) => db.prepare("INSERT INTO slot_options (slot_id, meal_id, part) VALUES (?, ?, ?)").run(s, m, part);

const chicken = ingredient("Chicken"),
  celery = ingredient("Celery"),
  oil = ingredient("Oil"),
  beans = ingredient("Beans"),
  oats = ingredient("Oats");
// Each meal is alone in its part, so it's eaten 7 times a week.
const porridge = meal("Porridge", [oats]),
  wrap = meal("Chicken Wrap", [chicken]),
  sticks = meal("Celery Plate", [celery]),
  roast = meal("Roast Chicken", [chicken]),
  dressed = meal("Dressed Greens", [oil]),
  cup = meal("Stew Cup", [beans]),
  // In no slot of the day, so no usual week eats it.
  picnic = meal("Picnic", [celery]);
const breakfast = slot("Breakfast", 1),
  lunch = slot("Lunch", 2),
  dinner = slot("Dinner", 3);
option(breakfast, porridge, 0);
option(lunch, wrap, 0);
option(lunch, sticks, 1);
option(dinner, roast, 0);
option(dinner, dressed, 1);
option(dinner, cup, 2);

const component = (input: Record<string, unknown>) => {
  const parsed = parseComponent(input);
  if ("error" in parsed) throw new Error(parsed.error);
  return saveComponent(parsed);
};
// 14 a week: half a week (4 days) eats 8.
const tray = component({
  name: "Chicken tray",
  kind: "meat",
  method: "roast",
  keepsDays: 4,
  ingredients: [{ ingredientId: chicken, qty: 1 }],
  meals: [
    { mealId: wrap, servings: 1 },
    { mealId: roast, servings: 1 },
  ],
});
// Keeps a week: made once a week.
const stalks = component({
  name: "Celery sticks",
  kind: "vegetable",
  method: "fill_jars",
  perContainer: 1,
  container: "jar",
  keepsDays: 7,
  ingredients: [{ ingredientId: celery, qty: 1 }],
  meals: [{ mealId: sticks, servings: 1 }],
});
// A batch of 14, 7 a week: lasts 2 weeks and keeps that long.
const dressing = component({
  name: "Dressing",
  kind: "sauce",
  method: "shake_jar",
  scales: false,
  batchServings: 14,
  keepsDays: 14,
  ingredients: [{ ingredientId: oil, qty: 1 }],
  meals: [{ mealId: dressed, servings: 1 }],
});
// A batch of 20, 7 a week: lasts 3 weeks, keeps 4 days, freezes. Half a week eats 4.
const stew = component({
  name: "Stew",
  kind: "other",
  method: "cook",
  scales: false,
  batchServings: 20,
  keepsDays: 4,
  freezes: true,
  ingredients: [{ ingredientId: beans, qty: 1 }],
  meals: [{ mealId: cup, servings: 1 }],
});
const pickles = component({
  name: "Pickles",
  kind: "vegetable",
  method: "shake_jar",
  keepsDays: 30,
  ingredients: [{ ingredientId: celery, qty: 1 }],
  meals: [{ mealId: picnic, servings: 1 }],
});

// This week's Sunday by the real clock: saving a tick drops the ticks of long-past weeks.
const SUNDAY = sundayOf(new Date());
const on = (offset: number) => new Date(SUNDAY.getFullYear(), SUNDAY.getMonth(), SUNDAY.getDate() + offset);
const at = (offset: number, skip: string[] = []) => prepWeek(on(offset), undefined, skip).standing;
const rows = (offset: number, skip: string[] = []) => at(offset, skip).groups.flatMap((g) => g.tasks);
const row = (componentId: number, offset = 0, skip: string[] = []) => rows(offset, skip).find((t) => t.componentId === componentId);
const tick = (componentId: number, offset: number, done = true) => setPrepDone(at(offset).week, row(componentId, offset)!.keys, done);
const doneKeys = () => (db.prepare("SELECT key FROM prep_done ORDER BY key").all() as { key: string }[]).map((r) => r.key);
const freezer = () => ({
  batches: (db.prepare("SELECT servings FROM freezer_batches ORDER BY id").all() as { servings: number }[]).map((r) => r.servings),
  drawn: (db.prepare("SELECT COALESCE(SUM(servings), 0) AS n FROM freezer_draws").get() as { n: number }).n,
});

test("each thing eaten is listed once, by kind, whatever day it is", () => {
  for (const offset of [0, 1, 3, 6]) {
    assert.deepEqual(
      rows(offset).map((t) => t.componentId),
      [tray, stalks, dressing, stew],
    );
  }
});

test("made to order: one standing amount, the larger cook's (4 days), with no day in it", () => {
  for (const offset of [0, 2, 3, 6]) {
    const t = row(tray, offset)!;
    assert.equal(t.short, "8 servings", "14 a week × 4 / 7");
    assert.deepEqual(t.amounts, ["800 g (~1 3/4 lb) Chicken"]);
    assert.doesNotMatch(`${t.short} ${t.text} ${t.note}`, /Sun|Wed/);
  }
});

test("something that keeps a week is made once a week, and its tick holds for the week", () => {
  assert.equal(row(stalks)!.short, "7 servings · 7 jars · once a week");
  tick(stalks, 1);
  assert.equal(row(stalks, 5)!.done, true);
  assert.deepEqual(doneKeys(), [`make:c${stalks}:Sunday`]);
  tick(stalks, 5, false);
  assert.equal(row(stalks, 1)!.done, false);
});

test("a fixed batch is one batch with how long it lasts, never doubled; nothing to record in a week it isn't due", () => {
  for (const offset of [0, 3, 7, 10]) assert.equal(row(dressing, offset)!.short, "1 batch of 14 servings · lasts about 2 weeks");
  const weeks = [row(dressing, 0)!, row(dressing, 7)!];
  const [due, off] = weeks[0].keys.length ? weeks : weeks.toReversed();
  assert.deepEqual(due.keys, [`make:c${dressing}:Sunday`]);
  assert.deepEqual(off.keys, []);
});

test("a frozen batch is servings kept thawed, said the same whatever the freezer holds; a tick still records it", () => {
  const before = row(stew)!;
  assert.equal(before.short, "Keep 4 servings thawed", "7 a week × 4 / 7");
  assert.equal(before.batchLine, "A batch of 20 servings lasts about 3 weeks: freeze the rest");
  assert.equal(before.text.includes("freeze the rest"), true);
  assert.equal("tickLine" in before, false);
  tick(stew, 0);
  assert.deepEqual(freezer(), { batches: [16], drawn: 0 });
  assert.equal(row(stew, 0)!.done, true);

  // The next half-week starts unticked and thaws from that batch.
  const next = row(stew, 3)!;
  assert.equal(next.done, false);
  assert.equal(next.short, "Keep 4 servings thawed");
  tick(stew, 3);
  assert.deepEqual(freezer(), { batches: [16], drawn: 4 });
  tick(stew, 3, false);
  tick(stew, 0, false);
  assert.deepEqual(freezer(), { batches: [], drawn: 0 });
});

test("a tick records one cook only, and clears when the next half-week starts", () => {
  tick(tray, 1);
  assert.deepEqual(doneKeys(), [`make:c${tray}:Sunday`]);
  assert.equal(row(tray, 2)!.done, true);
  assert.equal(row(tray, 3)!.done, false);
  tick(tray, 4);
  assert.deepEqual(doneKeys(), [`make:c${tray}:Sunday`, `make:c${tray}:Wednesday`]);
  tick(tray, 1, false);
  tick(tray, 4, false);
});

test("meals turned off shrink the amount or drop the row; a fixed batch stays whole", () => {
  assert.equal(row(tray, 0, ["Lunch"])!.short, "4 servings");
  assert.equal(row(tray, 0, ["Lunch"])!.usedIn, "Roast Chicken");
  assert.equal(row(stalks, 0, ["Lunch"]), undefined);
  assert.equal(row(dressing, 0, ["Lunch"])!.short, row(dressing, 0)!.short);
  assert.equal(row(stew, 0, ["Dinner"]), undefined);
  assert.deepEqual(rows(0, ["Breakfast", "Lunch", "Dinner"]), []);
});

test("what's in no usual meal stays listed, with any meal turned off", () => {
  for (const skip of [[], ["Lunch"], ["Breakfast", "Lunch", "Dinner"]]) {
    assert.deepEqual(
      at(0, skip).other.map((t) => [t.componentId, t.short, t.keys]),
      [[pickles, "Not in a usual week", []]],
    );
    assert.ok(prepWeek(on(0), undefined, skip).unscheduled.some((t) => t.componentId === pickles));
  }
});

test("the API ticks a row's keys together, as one step", async () => {
  const url = "http://test/api/prep/week";
  const got = await (await prepRoute.GET(new Request(url))).json();
  const t = got.standing.groups.flatMap((g: { tasks: unknown[] }) => g.tasks).find((x: { componentId: number }) => x.componentId === tray);
  const body = JSON.stringify({ week: got.standing.week, keys: t.keys, done: true });
  const answer = await (await prepRoute.PUT(new Request(url, { method: "PUT", body }), undefined)).json();
  assert.equal(answer.standing.groups[0].tasks[0].done, true);
  assert.deepEqual(parsePrepDone({ week: "2026-11-29", key: "make:c1:Sunday", done: true }), { week: "2026-11-29", keys: ["make:c1:Sunday"], done: true });
  for (const keys of [[], ["a", "b", "c"], "a", [1]]) assert.ok("error" in parsePrepDone({ week: "2026-11-29", keys, done: true }), JSON.stringify(keys));
});

test("meals with nothing made ahead that take cooking are listed under the list, by what's picked", () => {
  const cook = (m: number, minutes: number) => db.prepare("UPDATE meals SET fresh_minutes = ?, fresh_note = 'Cook it.' WHERE id = ?").run(minutes, m);
  cook(porridge, 2); // quicker than cooking
  cook(dressed, 30); // has something made ahead, so it's on the list already
  assert.deepEqual(at(0).onTheDay, []);
  cook(porridge, 20);
  assert.deepEqual(at(0).onTheDay, [{ mealId: porridge, name: "Porridge", slot: "Breakfast", minutes: 20, note: "Cook it.", recipeId: null }]);
  assert.deepEqual(at(0, ["Breakfast"]).onTheDay, []);
});

test("something kept on hand is listed though no meal eats it, and isn't in the fold", () => {
  const dough = component({ name: "Cookie dough", kind: "other", method: "bake", scales: false, batchServings: 36, freezes: true, stocked: true });
  const kept = at(0, ["Breakfast", "Lunch", "Dinner"]);
  assert.deepEqual(
    kept.groups.map((g) => [g.kind, g.title, g.tasks.map((t) => [t.componentId, t.short, t.batchLine, t.keys])]),
    [["stocked", "Kept on hand", [[dough, "Keep a batch in the freezer", "A batch makes 36", []]]]],
  );
  assert.deepEqual(
    kept.other.map((t) => t.componentId),
    [pickles],
  );
});
