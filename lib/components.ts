// Components: what's made ahead and eaten in typical meals (a roast, a sauce, a pot of grain). Each one is stored
// with what it is (kind), how it's made (method), what one serving is made of (ingredients with amounts), how big a
// batch is, how long it keeps and whether it freezes, and which meals use it and how much (meal_components). How much
// of it the week eats is worked out from those links and how often each meal is eaten (lib/week.ts); nothing about
// a component is read from free text.
import { getDb } from "./db.ts";
import { getOnlyDay } from "./queries.ts";
import { checkToolIds, setToolsOf, toolsOf, type ToolRef } from "./equipment.ts";
import { formatAmount, formatAmountPlain, parseServing, type Amount } from "./units.ts";
import { timesByMeal } from "./week.ts";

export const KINDS = ["meat", "vegetable", "starch", "sauce", "other"] as const;
export type Kind = (typeof KINDS)[number];
export const KIND_TITLES: Record<Kind, string> = { meat: "Meats", vegetable: "Vegetables", starch: "Starches", sauce: "Sauces", other: "Other" };
export const METHODS = ["roast", "brown", "bake", "cook", "grain", "shake_jar", "fill_jars"] as const;
export type Method = (typeof METHODS)[number];
export const METHOD_TITLES: Record<Method, string> = {
  roast: "Roast on a sheet pan",
  brown: "Brown in a frying pan",
  bake: "Bake",
  cook: "Cook following the recipe",
  grain: "Simmer a grain",
  shake_jar: "Mix in a jar by shaking",
  fill_jars: "Divide into jars",
};
export const CONTAINERS = ["jar", "container", "bag"] as const;
export type Container = (typeof CONTAINERS)[number];

const MAX_NAME = 100;
const MAX_LINES = 30;
const MAX_STEP = 500;
const MAX_ID = 2 ** 31;

export type ComponentInput = {
  name: string;
  kind: Kind;
  method: Method;
  scales: boolean;
  batchServings: number | null;
  perContainer: number | null;
  container: Container;
  makesIngredientId: number | null;
  keepsDays: number;
  freezes: boolean;
  ovenF: number | null;
  minutes: number | null;
  ingredients: { ingredientId: number; qty: number }[];
  meals: { mealId: number; servings: number }[];
  // The meal whose recipe says how it's made, when set by hand; null clears it; left out keeps what's stored.
  recipeId?: number | null;
  // The prep guide's how-to, each left out to keep what's stored: the steps in order, how it goes into a meal on the
  // day (reheat, portion), and the ids of the tools it uses (lib/equipment.ts).
  steps?: string[];
  serve?: string;
  toolIds?: number[];
  // Kept on hand whether or not a usual meal eats it, so Prep always lists it. Left out keeps what's stored.
  stocked?: boolean;
};
// An ingredient line, with what one serving of the component holds of it. serving: the ingredient's serving as
// written; perServing: that amount read into a unit, or null when the serving can't be read.
export type ComponentIngredient = {
  ingredientId: number;
  name: string;
  shopName: string;
  serving: string;
  qty: number;
  rawPerCooked: number | null;
  perServing: Amount | null;
};
// A meal it's in: servings of the component per serving of the meal, and how many times a week the meal is eaten.
export type ComponentMeal = { mealId: number; name: string; slot: string; servings: number; timesPerWeek: number };
// perWeek: servings of it the usual week eats. problems: where it and its meals disagree (see checkComponent).
// recipeId: the recipe set by hand (null = none set). recipe: the one that holds how it's made (see recipeOf).
export type Component = Omit<ComponentInput, "ingredients" | "meals" | "recipeId" | "steps" | "serve" | "toolIds" | "stocked"> & {
  id: number;
  stocked: boolean;
  steps: string[];
  serve: string;
  tools: ToolRef[];
  recipeId: number | null;
  recipe: { mealId: number; name: string } | null;
  ingredients: ComponentIngredient[];
  meals: ComponentMeal[];
  perWeek: number;
  problems: string[];
};

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0 && (x as number) < MAX_ID;
const positive = (x: unknown) => typeof x === "number" && Number.isFinite(x) && x > 0;

// Checks a component that came from outside (a form or the API). Returns it cleaned, or what was wrong.
export function parseComponent(input: unknown): ComponentInput | { error: string } {
  if (!isObject(input)) return { error: "Send a JSON object." };
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) return { error: "A component needs a name." };
  if (name.length > MAX_NAME) return { error: `name is longer than ${MAX_NAME} characters.` };
  if (!KINDS.includes(input.kind as Kind)) return { error: `kind must be one of ${KINDS.join(", ")}.` };
  if (!METHODS.includes(input.method as Method)) return { error: `method must be one of ${METHODS.join(", ")}.` };
  const scales = input.scales ?? true;
  if (typeof scales !== "boolean") return { error: "scales must be true or false." };
  const batchServings = input.batchServings ?? null;
  if (batchServings !== null && (!positive(batchServings) || (batchServings as number) > 1000)) return { error: "batchServings must be a number of servings, more than 0." };
  if (!scales && batchServings === null) return { error: "A component made in a fixed batch needs batchServings: how many servings one batch makes." };
  const perContainer = input.perContainer ?? null;
  if (perContainer !== null && (!positive(perContainer) || (perContainer as number) > 100)) return { error: "perContainer must be servings in one jar or container, more than 0." };
  const container = input.container ?? "container";
  if (!CONTAINERS.includes(container as Container)) return { error: `container must be one of ${CONTAINERS.join(", ")}.` };
  const makesIngredientId = input.makesIngredientId ?? null;
  if (makesIngredientId !== null && !isId(makesIngredientId)) return { error: "makesIngredientId must be an ingredient's id or null." };
  const keepsDays = input.keepsDays ?? 0;
  if (!Number.isInteger(keepsDays) || (keepsDays as number) < 0 || (keepsDays as number) > 365)
    return { error: "keepsDays must be a whole number of days from 0 to 365 (0 when not known)." };
  const freezes = input.freezes ?? false;
  if (typeof freezes !== "boolean") return { error: "freezes must be true or false." };
  const ovenF = input.ovenF ?? null;
  if (ovenF !== null && (!Number.isInteger(ovenF) || (ovenF as number) < 200 || (ovenF as number) > 550))
    return { error: "ovenF must be an oven temperature from 200 to 550 °F, or null." };
  const minutes = input.minutes ?? null;
  if (minutes !== null && (!Number.isInteger(minutes) || (minutes as number) < 1 || (minutes as number) > 600)) return { error: "minutes must be from 1 to 600, or null." };
  const lines = input.ingredients ?? [];
  if (!Array.isArray(lines) || lines.length > MAX_LINES) return { error: `ingredients must be a list of at most ${MAX_LINES} lines.` };
  const ingredients: ComponentInput["ingredients"] = [];
  for (const line of lines) {
    if (!isObject(line) || !isId(line.ingredientId) || !positive(line.qty))
      return { error: "Each ingredient needs an ingredientId and a qty (servings of that ingredient in one serving), more than 0." };
    if (ingredients.some((i) => i.ingredientId === line.ingredientId)) return { error: "An ingredient is listed twice." };
    ingredients.push({ ingredientId: line.ingredientId, qty: line.qty as number });
  }
  const uses = input.meals ?? [];
  if (!Array.isArray(uses) || uses.length > MAX_LINES) return { error: `meals must be a list of at most ${MAX_LINES}.` };
  const meals: ComponentInput["meals"] = [];
  for (const use of uses) {
    if (!isObject(use) || !isId(use.mealId)) return { error: "Each meal needs a mealId." };
    const servings = use.servings ?? 1;
    if (!positive(servings) || (servings as number) > 100) return { error: "servings must be servings of the component in one serving of the meal, more than 0." };
    if (meals.some((m) => m.mealId === use.mealId)) return { error: "A meal is listed twice." };
    meals.push({ mealId: use.mealId, servings: servings as number });
  }
  if (makesIngredientId !== null && ingredients.some((i) => i.ingredientId === makesIngredientId)) return { error: "A component can't be made of the ingredient it makes." };
  const recipeId = input.recipeId;
  if (recipeId !== undefined && recipeId !== null && !isId(recipeId)) return { error: "recipeId must be the id of the meal whose recipe says how it's made, or null." };
  const steps = input.steps;
  if (steps !== undefined && (!Array.isArray(steps) || steps.length > MAX_LINES || !steps.every((t) => typeof t === "string" && t.trim() && t.length <= MAX_STEP)))
    return { error: `steps must be a list of at most ${MAX_LINES} steps, each text of at most ${MAX_STEP} characters.` };
  const serve = input.serve;
  if (serve !== undefined && (typeof serve !== "string" || serve.length > MAX_STEP * 2)) return { error: `serve must be text of at most ${MAX_STEP * 2} characters.` };
  let toolIds: number[] | undefined;
  if (input.toolIds !== undefined) {
    const checked = checkToolIds(input.toolIds);
    if ("error" in checked) return checked;
    toolIds = checked;
  }
  const stocked = input.stocked;
  if (stocked !== undefined && typeof stocked !== "boolean") return { error: "stocked must be true or false." };
  return {
    name,
    kind: input.kind as Kind,
    method: input.method as Method,
    scales,
    batchServings: batchServings as number | null,
    perContainer: perContainer as number | null,
    container: container as Container,
    makesIngredientId: makesIngredientId as number | null,
    keepsDays: keepsDays as number,
    freezes,
    ovenF: ovenF as number | null,
    minutes: minutes as number | null,
    ingredients,
    meals,
    ...(recipeId === undefined ? {} : { recipeId: recipeId as number | null }),
    ...(steps === undefined ? {} : { steps: (steps as string[]).map((t) => t.trim()) }),
    ...(serve === undefined ? {} : { serve: (serve as string).trim() }),
    ...(toolIds === undefined ? {} : { toolIds }),
    ...(stocked === undefined ? {} : { stocked }),
  };
}

// Saves a component (a new one without an id), with its ingredient lines and meals, all at once. Returns its id.
// Throws with what's wrong when an ingredient or meal it names doesn't exist or the name is taken.
export function saveComponent(input: ComponentInput, id?: number): number {
  const db = getDb();
  const exists = (table: string, rowId: number) => !!db.prepare(`SELECT 1 FROM ${table} WHERE id = ?`).get(rowId);
  for (const line of input.ingredients) if (!exists("ingredients", line.ingredientId)) throw new Error(`No ingredient with id ${line.ingredientId}.`);
  for (const use of input.meals) if (!exists("meals", use.mealId)) throw new Error(`No meal with id ${use.mealId}.`);
  if (input.makesIngredientId !== null && !exists("ingredients", input.makesIngredientId)) throw new Error(`No ingredient with id ${input.makesIngredientId}.`);
  if (input.recipeId && !exists("meals", input.recipeId)) throw new Error(`No meal with id ${input.recipeId}.`);
  if (id !== undefined && !exists("components", id)) throw new Error("No component with that id.");
  const clash = db.prepare("SELECT id FROM components WHERE name = ? COLLATE NOCASE").get(input.name) as { id: number } | undefined;
  if (clash && clash.id !== id) throw new Error(`There's already a component called ${input.name}.`);
  const values = [
    input.name,
    input.kind,
    input.method,
    input.scales ? 1 : 0,
    input.batchServings,
    input.perContainer,
    input.container,
    input.makesIngredientId,
    input.keepsDays,
    input.freezes ? 1 : 0,
    input.ovenF,
    input.minutes,
  ];
  db.exec("BEGIN");
  try {
    if (id === undefined)
      id = Number(
        db
          .prepare(
            `INSERT INTO components (name, kind, method, scales, batch_servings, per_container, container, makes_ingredient_id, keeps_days, freezes, oven_f, minutes)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(...values).lastInsertRowid,
      );
    else
      db.prepare(
        `UPDATE components SET name = ?, kind = ?, method = ?, scales = ?, batch_servings = ?, per_container = ?, container = ?, makes_ingredient_id = ?,
         keeps_days = ?, freezes = ?, oven_f = ?, minutes = ? WHERE id = ?`,
      ).run(...values, id);
    if (input.recipeId !== undefined) db.prepare("UPDATE components SET recipe_meal_id = ? WHERE id = ?").run(input.recipeId, id);
    if (input.steps !== undefined) db.prepare("UPDATE components SET steps = ? WHERE id = ?").run(input.steps.join("\n"), id!);
    if (input.serve !== undefined) db.prepare("UPDATE components SET serve = ? WHERE id = ?").run(input.serve, id!);
    if (input.stocked !== undefined) db.prepare("UPDATE components SET stocked = ? WHERE id = ?").run(input.stocked ? 1 : 0, id!);
    if (input.toolIds !== undefined) setToolsOf("component_tools", id!, input.toolIds);
    db.prepare("DELETE FROM component_ingredients WHERE component_id = ?").run(id);
    input.ingredients.forEach((line, position) =>
      db.prepare("INSERT INTO component_ingredients (component_id, ingredient_id, qty, position) VALUES (?, ?, ?, ?)").run(id!, line.ingredientId, line.qty, position),
    );
    db.prepare("DELETE FROM meal_components WHERE component_id = ?").run(id);
    for (const use of input.meals) db.prepare("INSERT INTO meal_components (meal_id, component_id, servings) VALUES (?, ?, ?)").run(use.mealId, id, use.servings);
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
  return id;
}

export function removeComponent(id: number): boolean {
  return getDb().prepare("DELETE FROM components WHERE id = ?").run(id).changes > 0;
}

type Row = {
  id: number;
  name: string;
  kind: Kind;
  method: Method;
  scales: number;
  batch_servings: number | null;
  per_container: number | null;
  container: Container;
  makes_ingredient_id: number | null;
  keeps_days: number;
  freezes: number;
  oven_f: number | null;
  minutes: number | null;
  recipe_meal_id: number | null;
  steps: string;
  serve: string;
  stocked: number;
};

// The meal whose recipe says how a component is made: the one set by hand, else the only meal it's in that has a
// recipe. In several meals with a recipe and none set: null, as is one with no recipe anywhere (prep then shows its
// method in place). Only stored links, never a name.
export function recipeOf(recipeMealId: number | null, mealIds: number[]): { mealId: number; name: string } | null {
  const db = getDb();
  const named = (id: number) => {
    const row = db.prepare("SELECT id, name FROM meals WHERE id = ?").get(id) as { id: number; name: string } | undefined;
    return row && { mealId: row.id, name: row.name };
  };
  if (recipeMealId !== null) return named(recipeMealId) ?? null;
  const hasRecipe = db.prepare(
    "SELECT 1 FROM meals m WHERE m.id = ? AND (EXISTS (SELECT 1 FROM meal_sections s WHERE s.meal_id = m.id) OR EXISTS (SELECT 1 FROM meal_lines l WHERE l.meal_id = m.id))",
  );
  const withRecipe = mealIds.filter((id) => hasRecipe.get(id));
  return withRecipe.length === 1 ? (named(withRecipe[0]) ?? null) : null;
}

// Every component, A to Z within its kind, with how much of it the usual week eats. times: how many times a week
// each meal is eaten (from the base day unless given, for tests).
export function listComponents(times: Map<number, number> = timesByMeal(getOnlyDay().slots)): Component[] {
  const db = getDb();
  const rows = db.prepare("SELECT * FROM components ORDER BY name COLLATE NOCASE").all() as unknown as Row[];
  const slotOf = new Map(
    (db.prepare("SELECT o.meal_id, s.name FROM slot_options o JOIN day_slots s ON s.id = o.slot_id ORDER BY s.position, s.id").all() as { meal_id: number; name: string }[])
      .reverse()
      .map((r) => [r.meal_id, r.name]),
  );
  return rows
    .map((r) => {
      const ingredients = (
        db
          .prepare(
            `SELECT ci.ingredient_id, ci.qty, i.name, i.shop_name, i.serving, i.raw_per_cooked FROM component_ingredients ci JOIN ingredients i ON i.id = ci.ingredient_id
             WHERE ci.component_id = ? ORDER BY ci.position, i.name`,
          )
          .all(r.id) as { ingredient_id: number; qty: number; name: string; shop_name: string; serving: string; raw_per_cooked: number | null }[]
      ).map((i) => ({
        ingredientId: i.ingredient_id,
        name: i.name,
        shopName: i.shop_name,
        serving: i.serving,
        qty: i.qty,
        rawPerCooked: i.raw_per_cooked,
        perServing: scaled(parseServing(i.serving), i.qty),
      }));
      const meals = (
        db
          .prepare("SELECT mc.meal_id, m.name, mc.servings FROM meal_components mc JOIN meals m ON m.id = mc.meal_id WHERE mc.component_id = ? ORDER BY m.name COLLATE NOCASE")
          .all(r.id) as { meal_id: number; name: string; servings: number }[]
      ).map((m) => ({ mealId: m.meal_id, name: m.name, slot: slotOf.get(m.meal_id) ?? "", servings: m.servings, timesPerWeek: times.get(m.meal_id) ?? 0 }));
      const component = {
        id: r.id,
        name: r.name,
        kind: r.kind,
        method: r.method,
        scales: r.scales === 1,
        batchServings: r.batch_servings,
        perContainer: r.per_container,
        container: r.container,
        makesIngredientId: r.makes_ingredient_id,
        keepsDays: r.keeps_days,
        freezes: r.freezes === 1,
        ovenF: r.oven_f,
        minutes: r.minutes,
        recipeId: r.recipe_meal_id,
        steps: r.steps ? r.steps.split("\n") : [],
        serve: r.serve,
        stocked: r.stocked === 1,
        tools: toolsOf("component_tools", r.id),
        recipe: recipeOf(
          r.recipe_meal_id,
          meals.map((m) => m.mealId),
        ),
        ingredients,
        meals,
        perWeek: meals.reduce((sum, m) => sum + m.timesPerWeek * m.servings, 0),
        problems: [] as string[],
      };
      component.problems = checkComponent(component);
      return component;
    })
    .sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

const scaled = (a: Amount | null, by: number): Amount | null => (a ? { amount: a.amount * by, unit: a.unit } : null);
const close = (a: number, b: number) => Math.abs(a - b) <= 0.01 * Math.max(a, b) + 1e-9;

// Where a component and the meals it's in disagree, in words. A component that makes an ingredient must be that
// ingredient in each meal, as many servings as the link says. Otherwise each of its ingredients must be in each meal,
// at least as much as its servings of the component hold (the meal can have more of it from elsewhere).
export function checkComponent(c: Pick<Component, "name" | "makesIngredientId" | "ingredients" | "meals" | "stocked">): string[] {
  const db = getDb();
  const problems: string[] = [];
  // Something only kept on hand has no meal to take amounts from: its recipe lists them.
  if (c.ingredients.length === 0 && !(c.stocked && c.meals.length === 0)) problems.push(`${c.name} has no ingredients, so prep can't say how much to use.`);
  for (const i of c.ingredients) if (!i.perServing) problems.push(`${i.name}'s serving ("${i.serving}") can't be read as an amount.`);
  for (const m of c.meals) {
    const items = new Map(
      (db.prepare("SELECT ingredient_id, qty FROM meal_items WHERE meal_id = ?").all(m.mealId) as { ingredient_id: number; qty: number }[]).map((r) => [r.ingredient_id, r.qty]),
    );
    if (c.makesIngredientId !== null) {
      const has = items.get(c.makesIngredientId);
      if (has === undefined) problems.push(`${m.name} doesn't list the ingredient ${c.name} makes.`);
      else if (!close(has, m.servings)) problems.push(`${m.name} lists ${has} servings of what ${c.name} makes, but is linked to ${m.servings}.`);
      continue;
    }
    for (const i of c.ingredients) {
      const has = items.get(i.ingredientId);
      if (has === undefined) problems.push(`${m.name} doesn't list ${i.name}, which ${c.name} is made of.`);
      else if (has + 1e-9 < i.qty * m.servings && !close(has, i.qty * m.servings))
        problems.push(`${m.name} lists less ${i.name} than its ${m.servings} servings of ${c.name} hold.`);
    }
  }
  return problems;
}

// One ingredient's amount for this many servings of a component: raw weight when it's counted cooked.
export function lineAmount(line: ComponentIngredient, servings: number): { text: string; amount: Amount | null } {
  const label = line.shopName || line.name;
  const amount = scaled(line.perServing, servings);
  if (!amount) return { text: `${label}: ${trimNumber(line.qty * servings)} × ${line.serving}`, amount: null };
  if (line.rawPerCooked && amount.unit === "g") {
    const raw = { amount: amount.amount * line.rawPerCooked, unit: amount.unit };
    return { text: `${formatAmount(raw, label)} ${label}, uncooked (about ${formatAmountPlain(amount)} cooked)`, amount: raw };
  }
  return { text: amount.unit === "piece" ? `${formatAmount(amount)} × ${label}` : `${formatAmount(amount, label)} ${label}`, amount };
}

const trimNumber = (n: number) => String(Math.round(n * 100) / 100);

// "a, b and c".
export function listWords(items: string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// What to do to make this many servings of a component, in plain words, from its method and amounts. containers:
// how many jars or containers it goes into (0 when it isn't portioned).
export function stepText(c: Pick<Component, "name" | "method" | "ovenF" | "minutes" | "ingredients" | "container" | "perContainer">, servings: number): string {
  const list = listWords(c.ingredients.map((i) => lineAmount(i, servings).text));
  const oven = c.ovenF ? ` at ${c.ovenF}°F` : "";
  const time = c.minutes ? ` for about ${c.minutes} minutes` : "";
  const containers = c.perContainer ? Math.ceil(servings / c.perContainer - 1e-9) : 0;
  const into = containers ? ` Split it between ${plural(containers, c.container)}.` : "";
  switch (c.method) {
    case "roast":
      return `Spread ${list} on a sheet pan and roast${oven}${time}.${into}`;
    case "brown":
      return `Cook ${list} in a frying pan over medium-high heat, breaking it up with a spoon, until no pink is left${time ? `, about ${c.minutes} minutes` : ""}.${into}`;
    case "bake":
      return `Make ${c.name} following its recipe, using ${list}, and bake${oven}${time}.${into}`;
    case "cook":
      return `Cook ${c.name} following its recipe, using ${list}${time ? `, about ${c.minutes} minutes` : ""}.${into}`;
    case "grain":
      return `Rinse ${list}, then simmer covered in water following the package${time ? `, about ${c.minutes} minutes` : ""}, and let it cool.${into}`;
    case "shake_jar":
      return `Put ${list} in a clean jar, close the lid tightly and shake hard for about 10 seconds, until it looks evenly mixed.`;
    case "fill_jars": {
      const jars = containers || 1;
      const each = c.perContainer ? ` (${plural(c.perContainer, "serving")} each)` : "";
      // One ingredient (cut celery, chopped nuts) has nothing to stir in.
      const mix = c.ingredients.length > 1;
      if (jars === 1) return `Put ${list} in a ${c.container}, ${mix ? "stir, " : ""}close and refrigerate.`;
      return `Divide ${list} between ${plural(jars, c.container)}${each}, ${mix ? "stir each one, " : ""}close and refrigerate.`;
    }
  }
}
