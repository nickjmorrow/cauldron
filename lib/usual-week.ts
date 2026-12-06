// The usual week: everything the typical meals use in a week, added up per ingredient, grouped by aisle like the
// shopping list, so the fridge and cupboards can be checked against it before a trip. How much comes from each meal's
// ingredients (meal_items, the same amounts the nutrition totals use) times how often the meal is eaten (lib/week.ts).
// An ingredient that a component makes (a sauce made at home) is counted as what that component is made of.
import { getDb } from "./db.ts";
import { aisleTitle } from "./shopping.ts";
import { dayString, sundayOf } from "./prep-week.ts";
import { compareAisles, guessSection } from "./sections.ts";
import { getAisleContents } from "./store-map.ts";
import { formatAmount, parseServing } from "./units.ts";
import { getOnlyDay } from "./queries.ts";
import { timesByMeal } from "./week.ts";

// qty: servings of the ingredient a week. amount: that in words ("1.2 kg"), raw weight for what's counted cooked.
// meals: the usual meals it's in. have: ticked as at home this week. onList: an open shopping item is for it.
export type UsualItem = {
  ingredientId: number;
  name: string;
  fullName: string;
  qty: number;
  amount: string;
  meals: { id: number; name: string }[];
  have: boolean;
  onList: boolean;
};
export type UsualGroup = { title: string; holds: string; items: UsualItem[] };
export type UsualWeek = { week: string; groups: UsualGroup[] };

type Ingredient = { id: number; name: string; shop_name: string; serving: string; aisle: string; raw_per_cooked: number | null; bought: number };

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
function amountText(ingredient: Ingredient, qty: number): string {
  const per = parseServing(ingredient.serving);
  if (!per) return `${Math.round(qty * 10) / 10} × ${ingredient.serving}`;
  const amount = { amount: per.amount * qty, unit: per.unit };
  if (ingredient.raw_per_cooked && amount.unit === "g") return `${formatAmount({ amount: amount.amount * ingredient.raw_per_cooked, unit: "g" })} uncooked`;
  return formatAmount(amount);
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
  const byAisle = new Map<string, UsualItem[]>();
  for (const [ingredientId, { qty, meals }] of weeklyIngredients(times)) {
    const ingredient = db.prepare("SELECT id, name, shop_name, serving, aisle, raw_per_cooked, bought FROM ingredients WHERE id = ?").get(ingredientId) as unknown as Ingredient;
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
    };
    byAisle.set(aisle, [...(byAisle.get(aisle) ?? []), item]);
  }
  const groups = [...byAisle]
    .sort(([a], [b]) => compareAisles(a, b))
    .map(([aisle, items]) => ({
      title: aisleTitle(aisle),
      holds: contents[aisle] ?? "",
      items: items.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
    }));
  return { week, groups };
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

// Ticks an ingredient as at home for the week starting on this Sunday, or takes the tick back. Older weeks' go.
export function setHave(week: string, ingredientId: number, have: boolean): void {
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM ingredients WHERE id = ?").get(ingredientId)) throw new Error("No ingredient with that id.");
  if (have) db.prepare("INSERT OR IGNORE INTO usual_have (week, ingredient_id) VALUES (?, ?)").run(week, ingredientId);
  else db.prepare("DELETE FROM usual_have WHERE week = ? AND ingredient_id = ?").run(week, ingredientId);
  db.prepare("DELETE FROM usual_have WHERE week < ?").run(week);
}

// Checks {"week": "YYYY-MM-DD", "ingredientId": 3, "have": true} from outside.
export function parseHave(input: unknown): { week: string; ingredientId: number; have: boolean } | { error: string } {
  if (typeof input !== "object" || input === null) return { error: "Send a JSON object." };
  const { week, ingredientId, have } = input as Record<string, unknown>;
  if (typeof week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(week)) return { error: "week must be the week's Sunday, as YYYY-MM-DD." };
  if (!Number.isInteger(ingredientId) || (ingredientId as number) < 1) return { error: "ingredientId must be an ingredient's id." };
  if (typeof have !== "boolean") return { error: "have must be true or false." };
  return { week, ingredientId: ingredientId as number, have };
}
