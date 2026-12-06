import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

// Own database file, so the real one is never touched. Made-up meals only.
const FILE = "data/test-usual-week.db";
process.env.CAULDRON_DB = FILE;
const { getDb, migrateShoppingMealIds } = await import("./db.ts");
const { parseComponent, saveComponent } = await import("./components.ts");
const { getOnlyDay } = await import("./queries.ts");
const { addItem, getItem, updateItem } = await import("./shopping.ts");
const { parseHave, parseShopping, setHave, setShopping, usualWeek, weeklyIngredients } = await import("./usual-week.ts");
const { timesByMeal } = await import("./week.ts");

test.after(() => {
  for (const ext of ["", "-wal", "-shm"]) rmSync(FILE + ext, { force: true });
});

const db = getDb();
const id = (sql: string, ...args: (string | number | null)[]) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const day = getOnlyDay().id;
const lunch = id("INSERT INTO day_slots (day_id, name, position) VALUES (?, 'Lunch', 1)", day);
const ingredient = (name: string, serving: string, aisle = "", shop = "", raw: number | null = null) =>
  id("INSERT INTO ingredients (name, serving, status, aisle, shop_name, raw_per_cooked) VALUES (?, ?, 'approved', ?, ?, ?)", name, serving, aisle, shop, raw);
const meal = (name: string, items: [number, number][]) => {
  const m = id("INSERT INTO meals (name, status) VALUES (?, 'approved')", name);
  for (const [ing, qty] of items) db.prepare("INSERT INTO meal_items (meal_id, ingredient_id, qty) VALUES (?, ?, ?)").run(m, ing, qty);
  return m;
};
const rice = ingredient("Rice, cooked", "100 g", "5", "Rice", 0.4),
  egg = ingredient("Egg", "1 large egg (50 g)", "Dairy & eggs"),
  sauce = ingredient("Green sauce", "2 Tbsp", "Made at home"),
  herbs = ingredient("Parsley", "100 g", "Produce"),
  oil = ingredient("Olive oil", "100 g", "6");
// Lunch: a rice bowl (2 eggs, 150 g cooked rice, 1 serving of green sauce) or a plain omelette (3 eggs).
const bowl = meal("Rice Bowl", [
  [rice, 1.5],
  [egg, 2],
  [sauce, 1],
]);
const omelette = meal("Omelette", [[egg, 3]]);
id("INSERT INTO slot_options (slot_id, meal_id, part, times_per_week) VALUES (?, ?, 0, 4)", lunch, bowl);
id("INSERT INTO slot_options (slot_id, meal_id, part) VALUES (?, ?, 0)", lunch, omelette);
// The green sauce is made at home: one serving is 10 g parsley and 15 g oil.
const parsed = parseComponent({
  name: "Green sauce",
  kind: "sauce",
  method: "shake_jar",
  scales: false,
  batchServings: 8,
  makesIngredientId: sauce,
  ingredients: [
    { ingredientId: herbs, qty: 0.1 },
    { ingredientId: oil, qty: 0.15 },
  ],
  meals: [{ mealId: bowl, servings: 1 }],
});
if ("error" in parsed) throw new Error(parsed.error);
saveComponent(parsed);

const now = new Date(2026, 11, 2);
const find = (name: string) =>
  usualWeek(now)
    .groups.flatMap((g) => g.items)
    .find((i) => i.name === name)!;

test("weekly amounts are times a week × each meal's amounts, summed over meals", () => {
  const week = weeklyIngredients(timesByMeal(getOnlyDay().slots));
  // Bowl 4 times, omelette the 3 days left. Eggs: 4 × 2 + 3 × 3 = 17.
  assert.equal(week.get(egg)!.qty, 17);
  assert.equal(find("Egg").amount, "17");
  assert.deepEqual(
    find("Egg").meals.map((m) => m.name),
    ["Omelette", "Rice Bowl"],
  );
  // Rice is counted cooked (4 × 150 g = 600 g) and bought raw: 600 × 0.4 = 240 g.
  assert.equal(find("Rice").amount, "240 g uncooked");
});

test("an ingredient made at home is counted as what it's made of", () => {
  // 4 servings of sauce a week: 4 × 10 g parsley, 4 × 15 g oil. The sauce itself isn't something to buy.
  assert.equal(find("Parsley").amount, "40 g");
  assert.equal(find("Olive oil").amount, "60 g");
  assert.equal(find("Green sauce"), undefined);
});

test("groups follow the shopping list's aisle order", () => {
  assert.deepEqual(
    usualWeek(now).groups.map((g) => g.title),
    ["Aisle 5", "Aisle 6", "Produce", "Dairy & eggs"],
  );
});

test("have and on-the-list are stored, per week", () => {
  const { week } = usualWeek(now);
  assert.equal(week, "2026-11-29");
  setHave(week, egg, true);
  assert.equal(find("Egg").have, true);
  assert.equal(
    usualWeek(new Date(2026, 11, 7))
      .groups.flatMap((g) => g.items)
      .find((i) => i.name === "Egg")!.have,
    false,
    "a new week starts unticked",
  );
  const item = addItem({ name: "Parsley", qty: "40 g", mealIds: [bowl], ingredientId: herbs });
  assert.equal(find("Parsley").onList, true);
  assert.deepEqual(item.mealIds, [bowl]);
  assert.deepEqual(item.meals, ["Rice Bowl"]);
  assert.ok("error" in parseHave({ week, ingredientId: "x", have: true }));
});

test("shopping reasons link meals by id and keep other reasons as words", () => {
  const item = addItem({ name: "Lemons", meals: ["rice bowl", "A party"] });
  assert.deepEqual(item.mealIds, [bowl]);
  assert.deepEqual(item.meals, ["Rice Bowl", "A party"]);
  // Renaming the meal renames the reason everywhere, since it's a link.
  db.prepare("UPDATE meals SET name = 'Grain Bowl' WHERE id = ?").run(bowl);
  assert.deepEqual(getItem(item.id)!.meals, ["Grain Bowl", "A party"]);
  assert.deepEqual(updateItem(item.id, { meals: ["Omelette"] })!.mealIds, [omelette]);
  assert.deepEqual(getItem(item.id)!.meals, ["Omelette"]);
  db.prepare("UPDATE meals SET name = 'Rice Bowl' WHERE id = ?").run(bowl);
});

test("the move to meal ids maps names, keeps the rest, and runs once", () => {
  const old = id("INSERT INTO shopping_items (name, meals) VALUES ('Old item', ?)", JSON.stringify(["omelette", "Later"]));
  db.prepare("DELETE FROM migrations WHERE name = 'shopping-meal-ids'").run();
  const { unmatched } = migrateShoppingMealIds(db);
  assert.ok(unmatched.includes("Later"));
  assert.deepEqual(getItem(old)!.meals, ["Omelette", "Later"]);
  assert.deepEqual(migrateShoppingMealIds(db), { unmatched: [] }, "a second run does nothing");
});

test("an ingredient marked as not bought (water) stays off the usual week, and the fields are checked", () => {
  setShopping(herbs, { shopName: "", rawPerCooked: null, bought: false });
  assert.equal(find("Parsley"), undefined);
  setShopping(herbs, { shopName: "Flat parsley", rawPerCooked: null, bought: true });
  assert.equal(find("Flat parsley").amount, "40 g");
  assert.ok("error" in parseShopping({ rawPerCooked: "0" }));
  assert.ok("error" in parseShopping({ bought: "yes" }));
  assert.deepEqual(parseShopping({ shopName: " Rice ", rawPerCooked: "0.4" }), { shopName: "Rice", rawPerCooked: 0.4, bought: true });
  assert.throws(() => setShopping(99999, { shopName: "", rawPerCooked: null, bought: true }), /No ingredient/);
});
