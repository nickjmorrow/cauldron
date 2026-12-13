// The usual week: everything the typical meals use in a week, added up per ingredient, grouped by aisle like the
// shopping list, so the fridge and cupboards can be checked against it before a trip. How much comes from each meal's
// ingredients (meal_items, the same amounts the nutrition totals use) times how often the meal is eaten (lib/week.ts).
// An ingredient that a component makes (a sauce made at home) is counted as what that component is made of.
import { getDb } from "./db.ts";
import { addItem, aisleTitle, removeItem, type ShoppingItem } from "./shopping.ts";
import { dayString, sundayOf } from "./prep-week.ts";
import { compareAisles, guessSection } from "./sections.ts";
import {
  addStapleToList,
  groupOrder,
  listStaples,
  setStapleCheckEvery,
  setStapleHave,
  staplesHad,
  staplesLastChecked,
  staplesOnList,
  staplesCheckNow,
  staplesRarelyFrom,
  type Staple,
} from "./staples.ts";
import { getAisleContents } from "./store-map.ts";
import { formatAmount, formatAmountPlain, parseServing } from "./units.ts";
import { getOnlyDay } from "./queries.ts";
import { timesByMeal } from "./week.ts";

// qty: servings of the ingredient a week. amount: that in words ("1.2 kg"), raw weight for what's counted cooked.
// meals: the usual meals it's in. have: ticked as at home this week. onList: an open shopping item is for it.
// checkEvery: how many weeks apart it needs checking (1: every week; more for what rarely runs out).
// nextCheck: for one not due this week, the Sunday of the week it's due again. stapleId: set for a staple (lib/staples.ts),
// which has no ingredient (ingredientId 0), no meals and what to buy as its amount.
export type UsualItem = {
  ingredientId: number;
  name: string;
  fullName: string;
  qty: number;
  amount: string;
  meals: { id: number; name: string }[];
  have: boolean;
  onList: boolean;
  checkEvery?: number;
  nextCheck?: string;
  stapleId?: number;
};
export type UsualGroup = { title: string; holds: string; items: UsualItem[] };
// groups: what needs checking this week, by aisle. rarely: what rarely runs out and isn't due this week, by name;
// ticking or adding one counts as checking it, which brings it back into the week. toAdd: how many items in groups
// are neither ticked nor on the list (what "Add all unticked" would add). Staples he keeps come after the aisles, in
// groups of their own (holds "Staples"). suggested: staples suggested to him, awaiting a yes or no.
export type UsualWeek = { week: string; groups: UsualGroup[]; rarely?: UsualItem[]; toAdd?: number; suggested?: Staple[] };

// Whether an item checked every `every` weeks, last checked in week `last`, waits this week: only while fewer weeks
// than that have passed, and never in the week it was checked or while it's on the list. `from`: the week it was
// marked "Rarely runs out", which holds it back from that week on (so marking it moves it into the fold at once)
// until it's ticked or added again. `now`: the week "Check rarely items now" made it due (check_now), which it is.
const waits = (week: string, every: number, last: string | undefined, onList: boolean, from: string | null = null, now: string | null = null) =>
  every > 1 &&
  !onList &&
  now !== week &&
  ((last !== undefined && last !== week && weeksBetween(last, week) < every) || (from !== null && from <= week && weeksBetween(from, week) < every));

// The week a waiting item is next checked: its interval after the later of its last check and when it was marked.
const nextCheck = (every: number, last: string | undefined, from: string | null) =>
  addWeeks(
    [last, from]
      .filter((w): w is string => !!w)
      .sort()
      .at(-1)!,
    every,
  );

// How many weeks apart "Rarely runs out" checks an item (the setting's other value is 1, every week).
export const RARELY_WEEKS = 4;

type Ingredient = {
  id: number;
  name: string;
  shop_name: string;
  serving: string;
  aisle: string;
  raw_per_cooked: number | null;
  bought: number;
  check_every_weeks: number;
  rarely_from: string | null;
  check_now: string | null;
};

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const sundayTime = (week: string) => Date.UTC(Number(week.slice(0, 4)), Number(week.slice(5, 7)) - 1, Number(week.slice(8, 10)));
const weeksBetween = (from: string, to: string) => Math.round((sundayTime(to) - sundayTime(from)) / WEEK_MS);
const addWeeks = (week: string, n: number) => new Date(sundayTime(week) + n * WEEK_MS).toISOString().slice(0, 10);

// The last week each ingredient was checked: ticked as at home, or put on the list from its ingredient. Derived
// from those rows rather than stored, so taking a tick back or removing the item takes the check back with it.
function lastChecked(upTo: string): Map<number, string> {
  const rows = getDb()
    .prepare(
      `SELECT ingredient_id, MAX(week) AS week FROM (
         SELECT ingredient_id, week FROM usual_have UNION ALL SELECT ingredient_id, week FROM usual_added
       ) WHERE week <= ? GROUP BY ingredient_id`,
    )
    .all(upTo) as { ingredient_id: number; week: string }[];
  return new Map(rows.map((r) => [r.ingredient_id, r.week]));
}

// Servings of each ingredient a week, by ingredient id, and the meals each is in. times: times a week by meal id.
export function weeklyIngredients(times: Map<number, number>): Map<number, { qty: number; meals: Map<number, string> }> {
  const db = getDb();
  const madeBy = new Map(
    (db.prepare("SELECT id, makes_ingredient_id FROM components WHERE makes_ingredient_id IS NOT NULL").all() as { id: number; makes_ingredient_id: number }[]).map((r) => [
      r.makes_ingredient_id,
      r.id,
    ]),
  );
  const partsOf = db.prepare("SELECT ingredient_id, qty FROM component_ingredients WHERE component_id = ?");
  const out = new Map<number, { qty: number; meals: Map<number, string> }>();
  const add = (ingredientId: number, qty: number, meal: { id: number; name: string }) => {
    const entry = out.get(ingredientId) ?? { qty: 0, meals: new Map<number, string>() };
    entry.qty += qty;
    entry.meals.set(meal.id, meal.name);
    out.set(ingredientId, entry);
  };
  for (const [mealId, perWeek] of times) {
    if (perWeek <= 0) continue;
    const meal = db.prepare("SELECT id, name FROM meals WHERE id = ?").get(mealId) as { id: number; name: string } | undefined;
    if (!meal) continue;
    for (const item of db.prepare("SELECT ingredient_id, qty FROM meal_items WHERE meal_id = ?").all(mealId) as { ingredient_id: number; qty: number }[]) {
      const component = madeBy.get(item.ingredient_id);
      if (component === undefined) add(item.ingredient_id, item.qty * perWeek, meal);
      else for (const part of partsOf.all(component) as { ingredient_id: number; qty: number }[]) add(part.ingredient_id, part.qty * item.qty * perWeek, meal);
    }
  }
  return out;
}

// "1.2 kg", "about 5" for counted things, raw weight for foods counted cooked.
function amountText(ingredient: Pick<Ingredient, "name" | "serving" | "raw_per_cooked">, qty: number, format = formatAmount): string {
  const per = parseServing(ingredient.serving);
  if (!per) return `${Math.round(qty * 10) / 10} × ${ingredient.serving}`;
  const amount = { amount: per.amount * qty, unit: per.unit };
  if (ingredient.raw_per_cooked && amount.unit === "g") return `${format({ amount: amount.amount * ingredient.raw_per_cooked, unit: "g" }, ingredient.name)} uncooked`;
  return format(amount, ingredient.name);
}
// The amount as a shopping item keeps it: without the US amount, which is added where the item is shown.
function storedAmount(ingredientId: number, qty: number): string {
  const ingredient = getDb().prepare("SELECT name, serving, raw_per_cooked FROM ingredients WHERE id = ?").get(ingredientId) as unknown as Pick<
    Ingredient,
    "name" | "serving" | "raw_per_cooked"
  >;
  return amountText(ingredient, qty, formatAmountPlain);
}

// The aisle an ingredient is in: its own, else where it was last on the shopping list, else a guess from its name.
function aisleOf(ingredient: Ingredient, name: string): string {
  if (ingredient.aisle) return ingredient.aisle;
  const remembered = getDb().prepare("SELECT aisle FROM shopping_items WHERE name = ? COLLATE NOCASE AND aisle != '' ORDER BY id DESC LIMIT 1").get(name) as
    | { aisle: string }
    | undefined;
  return remembered?.aisle ?? guessSection(name);
}

export function usualWeek(now = new Date(), times: Map<number, number> = timesByMeal(getOnlyDay().slots)): UsualWeek {
  const db = getDb();
  const week = dayString(sundayOf(now));
  const have = new Set((db.prepare("SELECT ingredient_id FROM usual_have WHERE week = ?").all(week) as { ingredient_id: number }[]).map((r) => r.ingredient_id));
  const open = db.prepare("SELECT ingredient_id, name FROM shopping_items WHERE cleared = 0 AND done_at IS NULL").all() as { ingredient_id: number | null; name: string }[];
  const contents = getAisleContents();
  const checked = lastChecked(week);
  const byAisle = new Map<string, UsualItem[]>();
  const rarely: UsualItem[] = [];
  for (const [ingredientId, { qty, meals }] of weeklyIngredients(times)) {
    const ingredient = db
      .prepare("SELECT id, name, shop_name, serving, aisle, raw_per_cooked, bought, check_every_weeks, rarely_from, check_now FROM ingredients WHERE id = ?")
      .get(ingredientId) as unknown as Ingredient;
    if (!ingredient.bought) continue;
    const name = ingredient.shop_name || ingredient.name;
    const aisle = aisleOf(ingredient, name);
    const item: UsualItem = {
      ingredientId,
      name,
      fullName: ingredient.name,
      qty,
      amount: amountText(ingredient, qty),
      meals: [...meals].map(([id, mealName]) => ({ id, name: mealName })).sort((a, b) => a.name.localeCompare(b.name)),
      have: have.has(ingredientId),
      onList: open.some((o) => o.ingredient_id === ingredientId || o.name.toLowerCase() === name.toLowerCase()),
      checkEvery: ingredient.check_every_weeks,
    };
    // Not due: it rarely runs out and was checked fewer weeks ago than its interval (this week's check keeps it shown).
    const last = checked.get(ingredientId);
    if (waits(week, ingredient.check_every_weeks, last, item.onList, ingredient.rarely_from, ingredient.check_now)) {
      rarely.push({ ...item, nextCheck: nextCheck(ingredient.check_every_weeks, last, ingredient.rarely_from) });
      continue;
    }
    byAisle.set(aisle, [...(byAisle.get(aisle) ?? []), item]);
  }
  const groups = [...byAisle]
    .sort(([a], [b]) => compareAisles(a, b))
    .map(([aisle, items]) => ({
      title: aisleTitle(aisle),
      holds: contents[aisle] ?? "",
      items: items.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
    }));
  const stapleChecked = staplesLastChecked(week);
  const had = staplesHad(week);
  const stapleOnList = staplesOnList();
  const stapleFrom = staplesRarelyFrom();
  const stapleNow = staplesCheckNow();
  const byGroup = new Map<string, UsualItem[]>();
  for (const s of listStaples("kept")) {
    const item: UsualItem = {
      ingredientId: 0,
      stapleId: s.id,
      name: s.name,
      fullName: s.name,
      qty: 0,
      amount: s.buy,
      meals: [],
      have: had.has(s.id),
      onList: stapleOnList.has(s.id),
      checkEvery: s.checkEvery,
    };
    const last = stapleChecked.get(s.id);
    const from = stapleFrom.get(s.id) ?? null;
    if (waits(week, s.checkEvery, last, item.onList, from, stapleNow.get(s.id) ?? null)) rarely.push({ ...item, nextCheck: nextCheck(s.checkEvery, last, from) });
    else byGroup.set(s.group, [...(byGroup.get(s.group) ?? []), item]);
  }
  groups.push(...[...byGroup].sort(([a], [b]) => groupOrder(a) - groupOrder(b) || a.localeCompare(b)).map(([title, items]) => ({ title, holds: "Staples", items })));
  const toAdd = groups.reduce((n, g) => n + g.items.filter((i) => !i.have && !i.onList).length, 0);
  return {
    week,
    groups,
    rarely: rarely.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
    toAdd,
    suggested: listStaples("suggested"),
  };
}

// Puts every item due this week that's neither ticked nor on the list onto the list, each with its week's amount
// and meals, as its own Add would. One transaction: all or none, and a second press finds them on the list and adds
// nothing. week must be the week the caller was shown, so a page left open past Saturday can't add the wrong week.
// lookUp marks guessed aisles as being looked up; the caller starts the lookups (lib/aisles.ts).
export function addAllUnticked(week: string, { now = new Date(), lookUp = false } = {}): ShoppingItem[] {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const usual = usualWeek(now);
    if (usual.week !== week) throw new Error("The week has changed since this was shown: reload and try again.");
    const added = usual.groups
      .flatMap((g) => g.items)
      .filter((i) => !i.have && !i.onList)
      .map((i) =>
        i.stapleId !== undefined
          ? addStapleToList(i.stapleId, { lookUp, now })
          : addItem({ name: i.name, qty: storedAmount(i.ingredientId, i.qty), mealIds: i.meals.map((m) => m.id), ingredientId: i.ingredientId }, { lookUp, now }),
      );
    db.exec("COMMIT");
    return added;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// The ticks one "Have the rest" made, so it can be taken back.
export type Ticked = { ingredientIds: number[]; stapleIds: number[] };

// Ticks every item due this week that's neither ticked nor on the list as at home: the other half of a weekly check
// where only what's needed was added. One transaction; week must be the week the caller was shown, as for Add all.
export function haveAllUnticked(week: string, now = new Date()): Ticked {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const usual = usualWeek(now);
    if (usual.week !== week) throw new Error("The week has changed since this was shown: reload and try again.");
    const left = usual.groups.flatMap((g) => g.items).filter((i) => !i.have && !i.onList);
    const ticked: Ticked = { ingredientIds: [], stapleIds: [] };
    for (const i of left) {
      if (i.stapleId !== undefined) {
        setStapleHave(week, i.stapleId, true);
        ticked.stapleIds.push(i.stapleId);
      } else {
        setHave(week, i.ingredientId, true);
        ticked.ingredientIds.push(i.ingredientId);
      }
    }
    db.exec("COMMIT");
    return ticked;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// The Weekly check's Reset menu, by hand (the calendar starts each week fresh on its own). "have": takes back this
// week's at-home ticks, so those items are open again. "rarelyNow": brings every waiting "Rarely runs out" item into
// this week's check, keeping its mark (check_now). "unmarkRarely": takes the mark off every item in the usual week
// that has it, so each is checked every week again. "startOver": "have" and "rarelyNow" together. None touches To
// buy; what's on it stays out of the check. week must be the week the caller was shown. Returns how many changed.
export type ResetWhat = "have" | "rarelyNow" | "unmarkRarely" | "startOver";
export const RESETS: ResetWhat[] = ["have", "rarelyNow", "unmarkRarely", "startOver"];
export type Reset = { have: number; rarelyNow: number; unmarked: number };

export function resetWeek(week: string, what: ResetWhat, now = new Date()): Reset {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const usual = usualWeek(now);
    if (usual.week !== week) throw new Error("The week has changed since this was shown: reload and try again.");
    const done: Reset = { have: 0, rarelyNow: 0, unmarked: 0 };
    if (what === "have" || what === "startOver")
      done.have = Number(db.prepare("DELETE FROM usual_have WHERE week = ?").run(week).changes) + Number(db.prepare("DELETE FROM staple_have WHERE week = ?").run(week).changes);
    if (what === "rarelyNow" || what === "startOver")
      for (const i of usual.rarely ?? []) {
        if (i.stapleId !== undefined) db.prepare("UPDATE staples SET check_now = ? WHERE id = ?").run(week, i.stapleId);
        else db.prepare("UPDATE ingredients SET check_now = ? WHERE id = ?").run(week, i.ingredientId);
        done.rarelyNow++;
      }
    if (what === "unmarkRarely")
      for (const i of [...usual.groups.flatMap((g) => g.items), ...(usual.rarely ?? [])].filter((i) => (i.checkEvery ?? 1) > 1)) {
        if (i.stapleId !== undefined) db.prepare("UPDATE staples SET check_every_weeks = 1, rarely_from = NULL, check_now = NULL WHERE id = ?").run(i.stapleId);
        else db.prepare("UPDATE ingredients SET check_every_weeks = 1, rarely_from = NULL, check_now = NULL WHERE id = ?").run(i.ingredientId);
        done.unmarked++;
      }
    db.exec("COMMIT");
    return done;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// Takes back a "Have the rest": removes those ticks for that week. Returns how many were still there.
export function undoHave(week: string, { ingredientIds, stapleIds }: Ticked): number {
  const db = getDb();
  const ing = db.prepare("DELETE FROM usual_have WHERE week = ? AND ingredient_id = ?");
  const st = db.prepare("DELETE FROM staple_have WHERE week = ? AND staple_id = ?");
  db.exec("BEGIN IMMEDIATE");
  try {
    const n = ingredientIds.reduce((c, id) => c + Number(ing.run(week, id).changes), 0) + stapleIds.reduce((c, id) => c + Number(st.run(week, id).changes), 0);
    db.exec("COMMIT");
    return n;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// Takes back an "Add all": removes those items, if they're still on the list and not checked off. Returns how many.
export function undoAdded(ids: number[]): number {
  const db = getDb();
  const open = db.prepare("SELECT 1 FROM shopping_items WHERE id = ? AND cleared = 0 AND done_at IS NULL");
  db.exec("BEGIN IMMEDIATE");
  try {
    const removed = ids.filter((id) => open.get(id) && removeItem(id)).length;
    db.exec("COMMIT");
    return removed;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// How many weeks apart an ingredient is checked: 1, every week, or RARELY_WEEKS for what rarely runs out.
// Marking it (more than 1) also holds it back from this week, so it moves into the "Rarely runs out" fold at once.
export function setCheckEvery(ingredientId: number, weeks: number, now = new Date()): void {
  const from = weeks > 1 ? dayString(sundayOf(now)) : null;
  const changed = getDb().prepare("UPDATE ingredients SET check_every_weeks = ?, rarely_from = ? WHERE id = ?").run(weeks, from, ingredientId);
  if (changed.changes === 0) throw new Error("No ingredient with that id.");
}

// What a shopping item traces to, by stored relation only: the ingredient it was added for, else the kept staple it
// was added for. Null for anything typed in by hand.
export function itemSource(itemId: number): { ingredientId: number } | { stapleId: number } | null {
  const db = getDb();
  const row = db.prepare("SELECT ingredient_id FROM shopping_items WHERE id = ?").get(itemId) as { ingredient_id: number | null } | undefined;
  if (!row) throw new Error("No item with that id.");
  if (row.ingredient_id !== null) return { ingredientId: row.ingredient_id };
  const staple = db.prepare("SELECT s.id FROM staple_added a JOIN staples s ON s.id = a.staple_id WHERE a.item_id = ? AND s.status = 'kept'").get(itemId) as
    | { id: number }
    | undefined;
  return staple ? { stapleId: staple.id } : null;
}

// Marks what a shopping item traces to as rarely running out (checked every RARELY_WEEKS) or back to every week.
// Throws when the item traces to nothing.
export function setItemRarely(itemId: number, rarely: boolean, now = new Date()): void {
  const source = itemSource(itemId);
  if (!source) throw new Error("That item wasn't added for an ingredient or a staple, so there's nothing to mark.");
  const weeks = rarely ? RARELY_WEEKS : 1;
  if ("ingredientId" in source) setCheckEvery(source.ingredientId, weeks, now);
  else setStapleCheckEvery(source.stapleId, weeks, now);
}

// What the usual week and prep steps need to know about buying an ingredient: the name it has on a shopping list,
// grams bought raw per gram eaten cooked (empty: counted as bought), and whether it's bought at all (water isn't).
export function parseShopping(input: Record<string, unknown>): { shopName: string; rawPerCooked: number | null; bought: boolean } | { error: string } {
  const shopName = typeof input.shopName === "string" ? input.shopName.trim() : "";
  const raw = input.rawPerCooked;
  const rawPerCooked = raw === null || raw === undefined || raw === "" ? null : Number(raw);
  if (rawPerCooked !== null && !(Number.isFinite(rawPerCooked) && rawPerCooked > 0 && rawPerCooked <= 10))
    return { error: "Raw per cooked must be a number above 0 (1.3 means 130 g raw makes 100 g cooked)." };
  const bought = input.bought ?? true;
  if (typeof bought !== "boolean") return { error: "bought must be true or false." };
  return { shopName, rawPerCooked, bought };
}

export function setShopping(ingredientId: number, { shopName, rawPerCooked, bought }: { shopName: string; rawPerCooked: number | null; bought: boolean }): void {
  const changed = getDb()
    .prepare("UPDATE ingredients SET shop_name = ?, raw_per_cooked = ?, bought = ? WHERE id = ?")
    .run(shopName, rawPerCooked, bought ? 1 : 0, ingredientId);
  if (changed.changes === 0) throw new Error("No ingredient with that id.");
}

// Ticks an ingredient as at home for the week starting on this Sunday, or takes the tick back. Older weeks' ticks
// stay: the last one is when it was last checked, which is what "Rarely runs out" counts from.
export function setHave(week: string, ingredientId: number, have: boolean): void {
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM ingredients WHERE id = ?").get(ingredientId)) throw new Error("No ingredient with that id.");
  if (have) {
    db.prepare("INSERT OR IGNORE INTO usual_have (week, ingredient_id) VALUES (?, ?)").run(week, ingredientId);
    db.prepare("UPDATE ingredients SET rarely_from = NULL WHERE id = ?").run(ingredientId); // ticking brings it back
  } else db.prepare("DELETE FROM usual_have WHERE week = ? AND ingredient_id = ?").run(week, ingredientId);
}

// Checks a PUT from outside: {"week": "YYYY-MM-DD", "ingredientId": 3, "have": true} ticks it, and
// {"ingredientId": 3, "checkEvery": 4} sets how many weeks apart it's checked (1 to 52).
export function parseHave(input: unknown): { week: string; ingredientId: number; have: boolean } | { ingredientId: number; checkEvery: number } | { error: string } {
  if (typeof input !== "object" || input === null) return { error: "Send a JSON object." };
  const { week, ingredientId, have, checkEvery } = input as Record<string, unknown>;
  if (checkEvery !== undefined) {
    if (!Number.isInteger(ingredientId) || (ingredientId as number) < 1) return { error: "ingredientId must be an ingredient's id." };
    if (!Number.isInteger(checkEvery) || (checkEvery as number) < 1 || (checkEvery as number) > 52) return { error: "checkEvery must be a whole number of weeks, 1 to 52." };
    return { ingredientId: ingredientId as number, checkEvery: checkEvery as number };
  }
  if (typeof week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(week)) return { error: "week must be the week's Sunday, as YYYY-MM-DD." };
  if (!Number.isInteger(ingredientId) || (ingredientId as number) < 1) return { error: "ingredientId must be an ingredient's id." };
  if (typeof have !== "boolean") return { error: "have must be true or false." };
  return { week, ingredientId: ingredientId as number, have };
}
