import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

// Own database file, so the real one is never touched. Made-up meals only.
const FILE = "data/test-usual-week.db";
process.env.CAULDRON_DB = FILE;
const { getDb, migrateShoppingMealIds } = await import("./db.ts");
const { parseComponent, saveComponent } = await import("./components.ts");
const { getOnlyDay } = await import("./queries.ts");
const { addItem, getItem, removeItem, updateItem } = await import("./shopping.ts");
const {
  addAllUnticked,
  haveAllUnticked,
  itemSource,
  parseHave,
  parseShopping,
  setCheckEvery,
  setHave,
  setItemRarely,
  setShopping,
  resetWeek,
  undoAdded,
  undoHave,
  usualWeek,
  weeklyIngredients,
} = await import("./usual-week.ts");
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

test("what rarely runs out is left out until it's due again, counting from when it was last checked", () => {
  const items = (d: Date) => usualWeek(d).groups.flatMap((g) => g.items);
  const rarely = (d: Date) => usualWeek(d).rarely!.map((i) => i.name);
  // Marking it holds it back from this week at once, so it moves into the fold.
  setCheckEvery(oil, 4, now);
  assert.equal(find("Olive oil"), undefined);
  assert.deepEqual(rarely(now), ["Olive oil"]);
  assert.equal(usualWeek(now).rarely![0].checkEvery, 4);
  assert.equal(usualWeek(now).rarely![0].nextCheck, "2026-12-27");
  setHave("2026-11-29", oil, true);
  assert.ok(find("Olive oil"), "ticked in the fold: back in the week, and stays there this week");
  const next = new Date(2026, 11, 8);
  assert.equal(
    items(next).find((i) => i.name === "Olive oil"),
    undefined,
  );
  assert.deepEqual(rarely(next), ["Olive oil"]);
  assert.equal(usualWeek(next).rarely![0].nextCheck, "2026-12-27");
  assert.ok(
    items(new Date(2026, 11, 28)).find((i) => i.name === "Olive oil"),
    "four weeks on: due again",
  );
  // Ticking it in a week it isn't due brings it forward; taking the tick back sends it back.
  setHave("2026-12-06", oil, true);
  assert.ok(items(next).find((i) => i.name === "Olive oil"));
  setHave("2026-12-06", oil, false);
  assert.deepEqual(rarely(next), ["Olive oil"]);
  // Putting it on the list from the usual week counts as checking it; removing the item takes that back.
  const added = addItem({ name: "Olive oil", qty: "1", ingredientId: oil }, { now: new Date(2026, 11, 28) });
  assert.equal(rarely(new Date(2027, 0, 4)).length, 0, "still on the list: shown");
  updateItem(added.id, { done: true });
  assert.equal(rarely(new Date(2027, 0, 4)).length, 1, "bought on Dec 28: not due the week after");
  removeItem(added.id);
  assert.equal(rarely(new Date(2027, 0, 4)).length, 0);
  setCheckEvery(oil, 1);
  assert.equal(usualWeek(next).rarely!.length, 0);
  assert.ok("error" in parseHave({ ingredientId: oil, checkEvery: 0 }));
  assert.ok("error" in parseHave({ ingredientId: oil, checkEvery: 53 }));
  assert.deepEqual(parseHave({ ingredientId: oil, checkEvery: 4 }), { ingredientId: oil, checkEvery: 4 });
  assert.throws(() => setCheckEvery(99999, 4), /No ingredient/);
  assert.throws(() => db.prepare("UPDATE ingredients SET check_every_weeks = 0 WHERE id = ?").run(oil), /CHECK/);
});

test("an item on the list marks what it was added for as rarely running out; one typed in has nothing to mark", () => {
  const forEgg = addItem({ name: "Eggs", qty: "12", ingredientId: egg }, { now });
  const typed = addItem({ name: "Birthday candles", qty: "" }, { now });
  assert.equal(getItem(forEgg.id)!.rarely, false);
  assert.equal("rarely" in getItem(typed.id)!, false, "no relation: no flag");
  assert.equal(itemSource(typed.id), null);
  assert.throws(() => setItemRarely(typed.id, true, now), /nothing to mark/);
  setItemRarely(forEgg.id, true, now);
  assert.equal(getItem(forEgg.id)!.rarely, true);
  assert.equal(usualWeek(now).rarely!.length, 0, "still on the list: shown in the week");
  updateItem(forEgg.id, { done: true });
  assert.deepEqual(
    usualWeek(now).rarely!.map((i) => i.name),
    ["Egg"],
    "bought: waits in the fold",
  );
  setItemRarely(forEgg.id, false, now);
  assert.equal(getItem(forEgg.id)!.rarely, false);
  assert.equal(usualWeek(now).rarely!.length, 0);
  removeItem(forEgg.id);
  removeItem(typed.id);
});

test("add all puts every unticked item on the list once, in one go, and can be taken back", () => {
  const later = new Date(2027, 1, 10);
  const before = usualWeek(later);
  const unticked = before.groups.flatMap((g) => g.items).filter((i) => !i.have && !i.onList);
  assert.ok(unticked.length >= 2);
  assert.equal(before.toAdd, unticked.length);
  setHave(before.week, unticked.find((i) => i.name !== "Rice")!.ingredientId, true);
  const added = addAllUnticked(before.week, { now: later });
  assert.equal(added.length, unticked.length - 1, "the ticked one stays off");
  const rice = added.find((i) => i.name === "Rice")!;
  assert.equal(rice.qty, "240 g uncooked");
  assert.deepEqual(rice.mealIds, [bowl]);
  assert.equal(usualWeek(later).toAdd, 0);
  assert.deepEqual(addAllUnticked(before.week, { now: later }), [], "a second press adds nothing");
  assert.throws(() => addAllUnticked("2027-01-03", { now: later }), /week has changed/);
  assert.equal(undoAdded(added.map((i) => i.id)), added.length);
  assert.equal(usualWeek(later).toAdd, unticked.length - 1);
  // Undo leaves alone what was checked off meanwhile.
  const again = addAllUnticked(before.week, { now: later });
  updateItem(again[0].id, { done: true });
  assert.equal(undoAdded(again.map((i) => i.id)), again.length - 1);
});

test("have the rest ticks every undecided item as at home, once, and can be taken back", () => {
  const later = new Date(2027, 2, 10);
  const before = usualWeek(later);
  const undecided = before.groups.flatMap((g) => g.items).filter((i) => !i.have && !i.onList);
  assert.ok(undecided.length >= 2);
  const needed = addItem({ name: undecided[0].name, qty: undecided[0].amount, ingredientId: undecided[0].ingredientId }, { now: later });
  const ticked = haveAllUnticked(before.week, later);
  assert.equal(ticked.ingredientIds.length + ticked.stapleIds.length, undecided.length - 1, "what's on the list isn't ticked");
  const after = usualWeek(later).groups.flatMap((g) => g.items);
  assert.ok(
    after.every((i) => i.have || i.onList),
    "nothing left to decide",
  );
  assert.equal(usualWeek(later).toAdd, 0);
  assert.deepEqual(haveAllUnticked(before.week, later), { ingredientIds: [], stapleIds: [] }, "a second press ticks nothing");
  assert.throws(() => haveAllUnticked("2027-01-03", later), /week has changed/);
  assert.equal(undoHave(before.week, ticked), undecided.length - 1);
  assert.equal(usualWeek(later).toAdd, undecided.length - 1);
  removeItem(needed.id);
});

test("an item typed into To buy by name counts as on the list, so putting the rest on skips it", () => {
  const week = "2026-12-13";
  const at = new Date(2026, 11, 14);
  const before = addAllUnticked(week, { now: at });
  undoAdded(before.map((i) => i.id));
  const typed = addItem({ name: "olive oil" });
  assert.equal(
    usualWeek(at)
      .groups.flatMap((g) => g.items)
      .find((i) => i.name === "Olive oil")!.onList,
    true,
  );
  const added = addAllUnticked(week, { now: at });
  assert.ok(!added.some((i) => i.name.toLowerCase() === "olive oil"), "not put on twice");
  assert.equal(added.length, before.length - 1);
  undoAdded(added.map((i) => i.id));
  removeItem(typed.id);
});

test("the Reset menu: have takes back the week's ticks only; To buy, Rarely and other weeks stay", () => {
  const at = new Date(2027, 4, 12);
  const before = usualWeek(at);
  const open = before.groups.flatMap((g) => g.items).filter((i) => !i.have && !i.onList && i.stapleId === undefined);
  assert.ok(open.length >= 3);
  const [listed, rare, ...rest] = open;
  const item = addItem({ name: listed.name, qty: listed.amount, ingredientId: listed.ingredientId }, { now: at });
  setCheckEvery(rare.ingredientId, 4, at);
  const lastWeek = "2027-05-02";
  setHave(lastWeek, rest[0].ingredientId, true);
  haveAllUnticked(before.week, at);
  assert.equal(usualWeek(at).toAdd, 0);
  assert.ok(resetWeek(before.week, "have", at).have >= rest.length);
  const after = usualWeek(at);
  const items = after.groups.flatMap((g) => g.items);
  assert.ok(!items.some((i) => i.have), "every tick of the week is gone");
  assert.equal(items.find((i) => i.ingredientId === listed.ingredientId)?.onList, true, "what's on To buy stays on it");
  assert.equal(after.toAdd, before.toAdd! - 2, "the one on To buy and the one now waiting as Rarely stay out");
  assert.ok(
    after.rarely?.some((i) => i.ingredientId === rare.ingredientId),
    "a waiting Rarely item stays in its fold",
  );
  assert.ok(getDb().prepare("SELECT 1 FROM usual_have WHERE week = ? AND ingredient_id = ?").get(lastWeek, rest[0].ingredientId), "last week's tick stays");
  assert.throws(() => resetWeek("2027-01-03", "have", at), /week has changed/);

  // Check rarely items now: due this week, mark kept; next week it waits again from this week's check.
  const now = resetWeek(before.week, "rarelyNow", at);
  assert.equal(now.rarelyNow, after.rarely!.length);
  const due = usualWeek(at);
  assert.equal(due.rarely!.length, 0);
  const back = due.groups.flatMap((g) => g.items).find((i) => i.ingredientId === rare.ingredientId)!;
  assert.equal(back.checkEvery, 4, "still marked Rarely");
  setHave(before.week, rare.ingredientId, true);
  assert.ok(
    usualWeek(new Date(2027, 4, 19)).rarely?.some((i) => i.ingredientId === rare.ingredientId),
    "waits again the next week",
  );
  setHave(before.week, rare.ingredientId, false);

  // Start over: ticks and waiting Rarely items together.
  setCheckEvery(rare.ingredientId, 4, at);
  getDb().prepare("UPDATE ingredients SET check_now = NULL WHERE id = ?").run(rare.ingredientId);
  setHave(before.week, rest[0].ingredientId, true);
  const all = resetWeek(before.week, "startOver", at);
  assert.equal(all.have, 1);
  assert.equal(all.rarelyNow, 1);
  assert.equal(all.unmarked, 0);

  // Unmark all rarely: the mark comes off.
  assert.equal(resetWeek(before.week, "unmarkRarely", at).unmarked, 1);
  assert.equal(getDb().prepare("SELECT check_every_weeks AS n FROM ingredients WHERE id = ?").get(rare.ingredientId)?.n, 1);
  assert.equal(resetWeek(before.week, "unmarkRarely", at).unmarked, 0, "nothing left to unmark");
  removeItem(item.id);
});
