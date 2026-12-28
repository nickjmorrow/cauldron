// The prep guide: every option of the day, in its slot, with what's made ahead for it and how much of it goes in
// (components, lib/components.ts) or, when nothing is, how long it takes made on the day (meals.fresh_minutes); each
// thing made ahead with its batch, keeping, how often, written steps and tools; and the kitchen tools with what uses
// them. The week it's worked out for is the usual week (lib/week.ts): each option eaten as often as the Day page says,
// which with no times set is every option in turn. A meal with neither is listed in `missing`.
import { getDb } from "./db.ts";
import { KIND_TITLES, listComponents, type Component, type Kind } from "./components.ts";
import { checkToolIds, listTools, setToolsOf, toolsOf, type Tool, type ToolRef } from "./equipment.ts";
import { cycleOf, halfWeek, whole } from "./prep-week.ts";
import { getOnlyDay } from "./queries.ts";
import { standardHint } from "./units.ts";
import { timesByMeal } from "./week.ts";

const WEEK = 7;
const MAX_NOTE = 500;

// What's made ahead for a meal and how much of it one serving of the meal takes ("170 g").
export type GuideAhead = { componentId: number; name: string; portion: string; serve: string };
// status: "ahead" (something is made ahead for it), "fresh" (nothing is: made on the day in fresh.minutes) or "missing".
export type GuideMeal = {
  mealId: number;
  name: string;
  part: string;
  timesPerWeek: number;
  status: "ahead" | "fresh" | "missing";
  ahead: GuideAhead[];
  fresh: { minutes: number; note: string } | null;
  tools: ToolRef[];
};
export type GuideSlot = { name: string; meals: GuideMeal[] };
// batch: how much to make and how much that is. store: where it keeps and how long. when: how often.
export type GuideComponent = {
  id: number;
  name: string;
  kind: Kind;
  kindTitle: string;
  perWeek: number;
  batch: string;
  store: string;
  when: string;
  steps: string[];
  serve: string;
  tools: ToolRef[];
  recipeId: number | null;
  recipeName: string | null;
  meals: { mealId: number; name: string; portion: string }[];
};
export type GuideTool = Tool & { usedBy: string[] };
export type PrepGuide = { slots: GuideSlot[]; components: GuideComponent[]; tools: GuideTool[]; missing: string[]; notOwned: string[] };

const round = (n: number) => Math.round(n * 10) / 10;
const servingsWord = (n: number) => `${round(n)} ${round(n) === 1 ? "serving" : "servings"}`;

// Grams in one serving of a component, counting millilitres as grams (close enough for water, broth, soy and oil),
// or null when an ingredient's serving isn't a weight or a volume, or when it's baked or simmered from raw
// ingredients (focaccia, a stew, a cooked sauce), whose weight changes in the cooking.
export function gramsPerServing(c: Pick<Component, "ingredients" | "method">): number | null {
  if (c.method === "bake" || c.method === "cook") return null;
  let sum = 0;
  for (const i of c.ingredients) {
    if (!i.perServing || (i.perServing.unit !== "g" && i.perServing.unit !== "ml")) return null;
    sum += i.perServing.amount;
  }
  return c.ingredients.length ? sum : null;
}

const gramsWord = (g: number) => (g >= 1000 ? `${round(g / 1000)} kg` : `${Math.round(g)} g`) + standardHint(Math.round(g));
// "170 g" for this many servings of it; when the weight isn't known, the share of a batch ("1 of the 6 servings a
// batch makes") or the servings.
const portionOf = (c: Pick<Component, "ingredients" | "method" | "scales" | "batchServings">, servings: number) => {
  const g = gramsPerServing(c);
  if (g !== null) return gramsWord(g * servings);
  return !c.scales && c.batchServings ? `${round(servings)} of the ${round(c.batchServings)} servings a batch makes` : servingsWord(servings);
};

// How much one go makes: a fixed batch, or what half a week eats.
function batchText(c: Component): string {
  const g = gramsPerServing(c);
  const weight = (servings: number) => (g === null ? "" : `, about ${gramsWord(g * servings)}`);
  if (!c.scales && c.batchServings) return `${servingsWord(c.batchServings)} a batch${weight(c.batchServings)}`;
  if (c.perWeek <= 0) return "Made to what the days need";
  if (c.keepsDays >= WEEK) return `${servingsWord(c.perWeek)} for the week${weight(c.perWeek)}`;
  return `${servingsWord(c.perWeek)} a week${weight(c.perWeek)}: keep about ${servingsWord(whole(halfWeek(c.perWeek)))} prepped for half a week`;
}

// How often it's made, the same way the week's checklist decides (lib/prep-week.ts).
function whenText(c: Component): string {
  if (c.perWeek <= 0) return "Not in a meal you eat in a usual week";
  if (c.scales) return c.keepsDays >= WEEK ? "Once a week" : "Every half week";
  const lasts = (c.batchServings! / c.perWeek) * WEEK;
  if (lasts < WEEK) return "Every half week";
  const keeps = c.keepsDays === 0 || c.keepsDays >= lasts;
  if (keeps || !c.freezes) {
    const weeks = cycleOf(c);
    return weeks === 1 ? "Once a week" : `Every ${weeks} weeks`;
  }
  return "Every half week: take portions out of the freezer, or make a batch when the freezer is out";
}

function storeText(c: Component): string {
  const fridge = c.keepsDays ? `Fridge, ${c.keepsDays} days` : "Fridge (how long it keeps isn't stored)";
  if (!c.freezes) return `${fridge}; doesn't freeze`;
  const lasts = c.scales || !c.batchServings || c.perWeek <= 0 ? 0 : (c.batchServings / c.perWeek) * WEEK;
  return lasts > c.keepsDays && c.keepsDays > 0 ? `${fridge}; the rest of the batch frozen in single servings` : `${fridge}; freezes`;
}

// The guide for the usual week. times: how many times a week each meal is eaten (from the base day unless given).
// skipped: the meals (slot names) to leave out, with what only they eat; amounts stay the whole week's.
export function prepGuide(times?: Map<number, number>, skipped: string[] = []): PrepGuide {
  const db = getDb();
  const day = getOnlyDay();
  const eaten = times ?? timesByMeal(day.slots);
  const components = listComponents(eaten);
  const byMeal = new Map<number, { c: Component; servings: number }[]>();
  for (const c of components) for (const m of c.meals) byMeal.set(m.mealId, [...(byMeal.get(m.mealId) ?? []), { c, servings: m.servings }]);
  const fresh = db.prepare("SELECT fresh_minutes, fresh_note FROM meals WHERE id = ?");

  const picked = day.slots.filter((s) => !skipped.includes(s.name));
  const pickedMeals = new Set(picked.flatMap((s) => s.parts.flatMap((p) => p.options.map((o) => o.meal.id))));
  // What no usual meal eats belongs to no meal, so it stays.
  const shown = components.filter((c) => picked.length === day.slots.length || c.perWeek <= 0 || c.meals.some((m) => m.timesPerWeek > 0 && pickedMeals.has(m.mealId)));
  const slots: GuideSlot[] = picked.map((slot) => ({
    name: slot.name,
    meals: slot.parts.flatMap((part) =>
      part.options.map((o): GuideMeal => {
        const row = fresh.get(o.meal.id) as { fresh_minutes: number | null; fresh_note: string } | undefined;
        const ahead = (byMeal.get(o.meal.id) ?? []).map(({ c, servings }) => ({ componentId: c.id, name: c.name, portion: portionOf(c, servings), serve: c.serve }));
        const made = row && row.fresh_minutes !== null ? { minutes: row.fresh_minutes, note: row.fresh_note } : null;
        return {
          mealId: o.meal.id,
          name: o.meal.name,
          part: part.name ?? "",
          timesPerWeek: round(eaten.get(o.meal.id) ?? 0),
          status: ahead.length ? "ahead" : made ? "fresh" : "missing",
          ahead,
          fresh: made,
          tools: toolsOf("meal_tools", o.meal.id),
        };
      }),
    ),
  }));

  const guideComponents: GuideComponent[] = shown.map((c) => ({
    id: c.id,
    name: c.name,
    kind: c.kind,
    kindTitle: KIND_TITLES[c.kind],
    perWeek: round(c.perWeek),
    batch: batchText(c),
    store: storeText(c),
    when: whenText(c),
    steps: c.steps,
    serve: c.serve,
    tools: c.tools,
    recipeId: c.recipe?.mealId ?? null,
    recipeName: c.recipe?.name ?? null,
    meals: c.meals.filter((m) => m.timesPerWeek > 0).map((m) => ({ mealId: m.mealId, name: m.name, portion: portionOf(c, m.servings) })),
  }));

  const usedBy = new Map<number, string[]>();
  for (const c of components) for (const t of c.tools) usedBy.set(t.id, [...(usedBy.get(t.id) ?? []), c.name]);
  const seen = new Set<number>();
  for (const slot of slots)
    for (const m of slot.meals) {
      if (seen.has(m.mealId)) continue;
      seen.add(m.mealId);
      for (const t of m.tools) usedBy.set(t.id, [...(usedBy.get(t.id) ?? []), m.name]);
    }
  const tools = listTools().map((t) => ({ ...t, usedBy: usedBy.get(t.id) ?? [] }));

  return {
    slots,
    components: guideComponents,
    tools,
    missing: [...new Set(slots.flatMap((s) => s.meals.filter((m) => m.status === "missing").map((m) => m.name)))],
    notOwned: tools.filter((t) => !t.owned).map((t) => t.name),
  };
}

export type MealPrepInput = { freshMinutes?: number | null; freshNote?: string; toolIds?: number[] };

// Checks how a meal is made on the day, from outside. Each field left out keeps what's stored.
export function parseMealPrep(input: unknown): MealPrepInput | { error: string } {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { error: "Send a JSON object." };
  const { freshMinutes, freshNote, toolIds } = input as Record<string, unknown>;
  const out: MealPrepInput = {};
  if (freshMinutes !== undefined) {
    if (freshMinutes !== null && (!Number.isInteger(freshMinutes) || (freshMinutes as number) < 0 || (freshMinutes as number) > 600))
      return { error: "freshMinutes must be whole minutes from 0 to 600, or null." };
    out.freshMinutes = freshMinutes as number | null;
  }
  if (freshNote !== undefined) {
    if (typeof freshNote !== "string" || freshNote.length > MAX_NOTE) return { error: `freshNote must be text of at most ${MAX_NOTE} characters.` };
    out.freshNote = freshNote.trim();
  }
  if (toolIds !== undefined) {
    const checked = checkToolIds(toolIds);
    if ("error" in checked) return checked;
    out.toolIds = checked;
  }
  return out;
}

// Saves how a meal is made on the day. Throws when there's no such meal.
export function setMealPrep(mealId: number, input: MealPrepInput): void {
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM meals WHERE id = ?").get(mealId)) throw new Error("No meal with that id.");
  db.exec("BEGIN");
  try {
    if (input.freshMinutes !== undefined) db.prepare("UPDATE meals SET fresh_minutes = ? WHERE id = ?").run(input.freshMinutes, mealId);
    if (input.freshNote !== undefined) db.prepare("UPDATE meals SET fresh_note = ? WHERE id = ?").run(input.freshNote, mealId);
    if (input.toolIds !== undefined) setToolsOf("meal_tools", mealId, input.toolIds);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
