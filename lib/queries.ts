import { getDb } from "./db.ts";
import { mealTotals, dayTotals, type Target } from "./compute.ts";
import type { Nutrients } from "./nutrients.ts";
import { goalTargetRows, type Goal, type Profile } from "./calculators.ts";
import type { VersionKey } from "./versions.ts";
import { chosenOptions, partKey } from "./chosen.ts";
import { resolveVersion, type Adjustment, type OptionAdjust } from "./resolve.ts";
import { timesByOption } from "./week.ts";

export type Status = "proposed" | "approved";
export type Ingredient = {
  id: number;
  name: string;
  serving: string;
  source: string;
  fdc_id: number | null;
  notes: string;
  status: Status;
  nutrients: Nutrients;
  category: string;
  aisle: string;
  shop_name: string;
  raw_per_cooked: number | null;
  bought: number;
};
export type Meal = { id: number; name: string; typical_slot: string; source: string; notes: string; status: Status; occasional: number };
export type MealWithTotals = Meal & { totals: Nutrients; items: { ingredient: Ingredient; qty: number }[] };

type Row = Record<string, unknown>;
const toIngredient = (r: Row): Ingredient => ({
  ...(r as unknown as Ingredient),
  nutrients: JSON.parse(r.nutrients as string),
});

// Meals imported without a breakdown are stored as one "1 meal" ingredient so their totals count.
// They are plumbing, not ingredients, so lists of ingredients leave them out.
export const STUB_SERVING = "1 meal";

export function listIngredients(status?: Status): Ingredient[] {
  const rows = status ? getDb().prepare("SELECT * FROM ingredients WHERE status = ? ORDER BY name").all(status) : getDb().prepare("SELECT * FROM ingredients ORDER BY name").all();
  return rows.map(toIngredient).filter((i) => i.serving !== STUB_SERVING);
}

// The meals each ingredient is in, by ingredient id, meals A to Z.
export function mealsUsing(): Map<number, { id: number; name: string }[]> {
  const rows = getDb()
    .prepare(`SELECT mi.ingredient_id, m.id, m.name FROM meal_items mi JOIN meals m ON m.id = mi.meal_id
    ORDER BY m.name COLLATE NOCASE`)
    .all() as { ingredient_id: number; id: number; name: string }[];
  const used = new Map<number, { id: number; name: string }[]>();
  for (const r of rows) used.set(r.ingredient_id, [...(used.get(r.ingredient_id) ?? []), { id: r.id, name: r.name }]);
  return used;
}

export function getMeal(id: number): MealWithTotals | undefined {
  const db = getDb();
  const meal = db.prepare("SELECT * FROM meals WHERE id = ?").get(id) as unknown as Meal | undefined;
  if (!meal) return undefined;
  const rows = db.prepare("SELECT i.*, mi.qty AS qty FROM meal_items mi JOIN ingredients i ON i.id = mi.ingredient_id WHERE mi.meal_id = ? ORDER BY i.name").all(id);
  const items = rows.map((r) => ({ ingredient: toIngredient(r), qty: r.qty as number }));
  // Only approved ingredients count; a proposed one shows in the meal but not in totals.
  const totals = mealTotals(items.filter((i) => i.ingredient.status === "approved").map((i) => ({ nutrients: i.ingredient.nutrients, qty: i.qty })));
  return { ...meal, totals, items };
}

export function listMeals(): MealWithTotals[] {
  const ids = getDb().prepare("SELECT id FROM meals ORDER BY name").all() as { id: number }[];
  return ids.map((r) => getMeal(r.id)!);
}

// timesPerWeek: how many times a week it's eaten, as stored (null = an equal share of its part; lib/week.ts).
export type SlotOption = { optionId: number; meal: MealWithTotals; isPlanned: boolean; timesPerWeek?: number | null; adjust?: OptionAdjust };
// A part is one thing eaten in the slot; several options in a part are variations of it. name: what the part is
// called ("Sauce"), when it has been given one.
export type Part = { part: number; name?: string; options: SlotOption[] };
export type Slot = { id: number; name: string; parts: Part[] };
// One of a day's versions (one per goal): the base day plus adjustments.
// `slots` is the day this version actually eats, already resolved; the base is on the Day.
export type Version = VersionKey & { id: number; dayId: number; status: Status; adjustments: Adjustment[]; slots: Slot[] };
export type Day = { id: number; name: string; notes: string; slots: Slot[]; versions: Version[] };

export { partKey };

// The base slots of a day, with their meals grouped into parts.
function loadSlots(dayId: number): Slot[] {
  const db = getDb();
  const slots = db.prepare("SELECT id, name FROM day_slots WHERE day_id = ? ORDER BY position, id").all(dayId) as { id: number; name: string }[];
  return slots.map((s) => {
    const parts = new Map<number, SlotOption[]>();
    for (const o of db.prepare("SELECT id, meal_id, is_planned, part, times_per_week FROM slot_options WHERE slot_id = ? ORDER BY part, id").all(s.id) as Row[]) {
      const list = parts.get(o.part as number) ?? [];
      list.push({ optionId: o.id as number, meal: getMeal(o.meal_id as number)!, isPlanned: !!o.is_planned, timesPerWeek: o.times_per_week as number | null });
      parts.set(o.part as number, list);
    }
    const names = new Map((db.prepare("SELECT part, name FROM slot_part_names WHERE slot_id = ?").all(s.id) as { part: number; name: string }[]).map((r) => [r.part, r.name]));
    return { ...s, parts: [...parts].map(([part, options]) => ({ part, name: names.get(part) ?? "", options })) };
  });
}

function loadAdjustments(versionId: number): Adjustment[] {
  const rows = getDb()
    .prepare("SELECT id, kind, option_id, slot_id, meal_id, ingredient_id, qty, factor FROM version_adjustments WHERE version_id = ? ORDER BY id")
    .all(versionId) as Row[];
  return rows.map((r): Adjustment => {
    if (r.kind === "remove") return { id: r.id as number, kind: "remove", optionId: r.option_id as number };
    if (r.kind === "scale") return { id: r.id as number, kind: "scale", optionId: r.option_id as number, factor: r.factor as number };
    if (r.kind === "plan") return { id: r.id as number, kind: "plan", optionId: r.option_id as number };
    return {
      id: r.id as number,
      kind: "add",
      slotId: r.slot_id as number,
      mealId: r.meal_id as number | null,
      ingredientId: r.ingredient_id as number | null,
      qty: r.qty as number,
    };
  });
}

export function getDay(id: number): Day | undefined {
  const db = getDb();
  const day = db.prepare("SELECT id, name, notes FROM days WHERE id = ?").get(id) as unknown as Omit<Day, "slots" | "versions"> | undefined;
  if (!day) return undefined;
  const slots = loadSlots(id);
  const ingredients = new Map(listIngredients().map((i) => [i.id, i]));
  const lookup = { meal: (mealId: number) => getMeal(mealId), ingredient: (ingredientId: number) => ingredients.get(ingredientId) };
  const versions = db.prepare("SELECT id, day_id, goal, status FROM day_versions WHERE day_id = ? ORDER BY id").all(id) as Row[];
  return {
    ...day,
    slots,
    versions: versions.map((v) => {
      const adjustments = loadAdjustments(v.id as number);
      return {
        id: v.id as number,
        dayId: v.day_id as number,
        goal: v.goal as Goal,
        status: v.status as Status,
        adjustments,
        slots: resolveVersion(slots, adjustments, lookup),
      };
    }),
  };
}

// There is one day. A database that has none (a fresh install) gets it here; with several, the first by position is the one.
// Names a part of a base slot; an empty name takes the name away.
export function namePart(slotId: number, part: number, name: string): void {
  const db = getDb();
  if (!name.trim()) db.prepare("DELETE FROM slot_part_names WHERE slot_id = ? AND part = ?").run(slotId, part);
  else
    db.prepare("INSERT INTO slot_part_names (slot_id, part, name) VALUES (?, ?, ?) ON CONFLICT (slot_id, part) DO UPDATE SET name = excluded.name").run(slotId, part, name.trim());
}

export function getOnlyDay(): Day {
  const db = getDb();
  const row = db.prepare("SELECT id FROM days ORDER BY position, id LIMIT 1").get() as { id: number } | undefined;
  const id = row?.id ?? Number(db.prepare("INSERT INTO days (name, position) VALUES ('Standard day', 1)").run().lastInsertRowid);
  return getDay(id)!;
}

export function listDays(): Day[] {
  return (getDb().prepare("SELECT id FROM days ORDER BY position, id").all() as { id: number }[]).map((r) => getDay(r.id)!);
}

// "Shake + Greens" for things eaten together, "A / B" for variations of one of them.
export function describeSlot(slot: Slot): string {
  return slot.parts.map((p) => p.options.map((o) => o.meal.name).join(" / ")).join(" + ");
}

// The typical day: a seventh of the usual week, each option counted as often as it's eaten (lib/week.ts).
export function averageTotals(slots: Slot[]): Nutrients {
  const times = timesByOption(slots);
  const total: Record<string, number> = {};
  for (const slot of slots)
    for (const part of slot.parts)
      for (const option of part.options) {
        const share = (times.get(option.optionId) ?? 0) / 7;
        for (const [k, v] of Object.entries(option.meal.totals)) total[k] = (total[k] ?? 0) + (v as number) * share;
      }
  return total as Nutrients;
}

export function totalsForChoice(version: { slots: Slot[] }, chosen: Record<string, number> = {}): Nutrients {
  return dayTotals(chosenOptions(version.slots, chosen).map(({ option }) => option.meal.totals));
}

// Shared targets, with calories and macros taken from the given goal.
export function listTargets(goal: Goal): Record<string, Target> {
  const db = getDb();
  const out: Record<string, Target> = {};
  for (const r of db.prepare("SELECT * FROM targets").all() as Row[]) {
    out[r.nutrient as string] = { daily: r.daily as number | null, type: r.type as Target["type"] };
  }
  for (const r of db.prepare("SELECT * FROM goal_targets WHERE goal = ?").all(goal) as Row[]) {
    out[r.nutrient as string] = { daily: r.daily as number, type: null };
  }
  return out;
}

// Recomputes the calories and macro targets for every goal from the profile.
export function saveGoalTargets(profile: Profile) {
  const set = getDb().prepare("INSERT INTO goal_targets (goal, nutrient, daily) VALUES (?, ?, ?) ON CONFLICT(goal, nutrient) DO UPDATE SET daily = excluded.daily");
  for (const r of goalTargetRows(profile)) set.run(r.goal, r.nutrient, r.daily);
}

export function versionExists(dayId: number, goal: Goal): boolean {
  return !!getDb().prepare("SELECT 1 FROM day_versions WHERE day_id = ? AND goal = ?").get(dayId, goal);
}

// Copies one version's adjustments onto another, so a new version starts out like an existing one.
function copyAdjustments(from: number, to: number) {
  getDb()
    .prepare(
      `INSERT INTO version_adjustments (version_id, kind, option_id, slot_id, meal_id, ingredient_id, qty, factor)
     SELECT ?, kind, option_id, slot_id, meal_id, ingredient_id, qty, factor FROM version_adjustments WHERE version_id = ?`,
    )
    .run(to, from);
}

// No transaction of its own: callers that already hold one use this.
export function insertVersion(dayId: number, goal: Goal, status: Status, copyFrom?: number): number {
  const id = Number(getDb().prepare("INSERT INTO day_versions (day_id, goal, status) VALUES (?, ?, ?)").run(dayId, goal, status).lastInsertRowid);
  if (copyFrom !== undefined) copyAdjustments(copyFrom, id);
  return id;
}

// Adds a version to a day, optionally starting from another version's adjustments. An existing version is returned untouched.
export function createVersion(dayId: number, goal: Goal, opts: { status?: Status; copyFrom?: number } = {}): number {
  const db = getDb();
  const existing = db.prepare("SELECT id FROM day_versions WHERE day_id = ? AND goal = ?").get(dayId, goal) as { id: number } | undefined;
  if (existing) return existing.id;
  db.exec("BEGIN");
  try {
    const id = insertVersion(dayId, goal, opts.status ?? "approved", opts.copyFrom);
    db.exec("COMMIT");
    return id;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

// Rejects a proposed version; an approved one is never removed this way.
export function rejectVersion(id: number) {
  getDb().prepare("DELETE FROM day_versions WHERE id = ? AND status = 'proposed'").run(id);
}

// Things waiting for approval: ingredients, meals, day versions, suggested changes and liked foods.
export function pendingCount(): number {
  return (
    getDb()
      .prepare(
        "SELECT (SELECT COUNT(*) FROM ingredients WHERE status='proposed') + (SELECT COUNT(*) FROM meals WHERE status='proposed') + (SELECT COUNT(*) FROM day_versions WHERE status='proposed') + (SELECT COUNT(*) FROM proposals WHERE status='pending') + (SELECT COUNT(*) FROM liked_foods WHERE status='proposed') AS n",
      )
      .get() as { n: number }
  ).n;
}

export type Location = { id: number; parent_id: number | null; name: string; position: number };

export function listLocations(): Location[] {
  return getDb().prepare("SELECT * FROM locations ORDER BY position, id").all() as unknown as Location[];
}

// Ingredient ids that no meal uses (proposed meals count: they're in a meal, just not approved yet).
export function unusedIngredientIds(): Set<number> {
  const rows = getDb().prepare("SELECT id FROM ingredients WHERE id NOT IN (SELECT ingredient_id FROM meal_items)").all() as { id: number }[];
  return new Set(rows.map((r) => r.id));
}

export type Placement = { ingredient_id: number; location_id: number; status: Status };

export function listPlacements(): Placement[] {
  return getDb().prepare("SELECT ingredient_id, location_id, status FROM ingredient_locations").all() as unknown as Placement[];
}

// What the Day tab actually uses: meals in the base day or added to an approved version, and every ingredient in them
// (fixed-total meal stand-ins included), so the other pages can hide the rest of the collection.
export function inUse(day: Day): { meals: Set<number>; ingredients: Set<number> } {
  const meals = new Set<number>(),
    ingredients = new Set<number>();
  for (const slot of [...day.slots, ...day.versions.filter((v) => v.status === "approved").flatMap((v) => v.slots)]) {
    for (const part of slot.parts)
      for (const option of part.options) {
        if (option.meal.id > 0) meals.add(option.meal.id);
        for (const item of option.meal.items) ingredients.add(item.ingredient.id);
      }
  }
  return { meals, ingredients };
}

// Meals marked as cooked occasionally, and every ingredient in them.
export function occasionalUse(): { meals: Set<number>; ingredients: Set<number> } {
  const db = getDb();
  const meals = db.prepare("SELECT id FROM meals WHERE occasional = 1").all() as { id: number }[];
  const items = db.prepare("SELECT DISTINCT mi.ingredient_id AS id FROM meal_items mi JOIN meals m ON m.id = mi.meal_id WHERE m.occasional = 1").all() as { id: number }[];
  return { meals: new Set(meals.map((r) => r.id)), ingredients: new Set(items.map((r) => r.id)) };
}

// Every real ingredient in the base day or added to an approved version, variations included.
export function dayIngredients(day: Day): Ingredient[] {
  const byId = new Map<number, Ingredient>();
  for (const slot of [...day.slots, ...day.versions.filter((v) => v.status === "approved").flatMap((v) => v.slots)]) {
    for (const part of slot.parts) {
      for (const option of part.options) {
        for (const item of option.meal.items) {
          if (item.ingredient.serving !== STUB_SERVING) byId.set(item.ingredient.id, item.ingredient);
        }
      }
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function getProfile(): Profile | null {
  const r = getDb().prepare("SELECT * FROM profile WHERE id = 1").get() as Row | undefined;
  if (!r) return null;
  return {
    age: r.age as number,
    sex: r.sex as Profile["sex"],
    heightCm: r.height_cm as number,
    weightKg: r.weight_kg as number,
    workoutDays: r.workout_days as number,
  };
}
