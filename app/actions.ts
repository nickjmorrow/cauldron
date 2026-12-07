"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { UNDO_COOKIE, currentUndoKey, latest, undo, undoable } from "../lib/undo.ts";
import { getDb } from "../lib/db.ts";
import { GOALS, parseProfile, planTargets } from "../lib/calculators.ts";
import { createVersion, getOnlyDay, namePart, rejectVersion, saveGoalTargets } from "../lib/queries.ts";
import { parseVersionKey } from "../lib/versions.ts";
import { NUTRIENTS } from "../lib/nutrients.ts";
import { CATEGORIES, HOMEMADE } from "../lib/categories.ts";
import { SECTIONS } from "../lib/sections.ts";
import { getAisleContents } from "../lib/store-map.ts";
import { acceptProposal, createFixAllProposals, createFixProposal, createMatchAllProposals, dismissProposal } from "../lib/fixes.ts";
import { setTolerance } from "../lib/tolerances.ts";
import { proposeIngredients, proposeLikes, proposeMeal, proposePlacements } from "../lib/ai.ts";
import { approveLike, likeFood, rejectLike, renameLikedSlot, unlikeFood } from "../lib/likes.ts";
import { cleanAisle, clearDone, getHidden, parseChange, removeItem, setHidden, updateItem, type ItemChange } from "../lib/shopping.ts";
import { addAllAndLookUp, addAndLookUp, addStapleAndLookUp } from "../lib/aisles.ts";
import { addStaple, parseStaple, removeStaple, setStapleCheckEvery, setStapleHave, settleSuggestions, updateStaple, type StapleStatus } from "../lib/staples.ts";
import { parseRecipe, saveRecipe } from "../lib/recipes.ts";
import { changeSupplement, parseSupplement, removeSupplement, saveSupplement } from "../lib/supplements.ts";
import { parseComponent, removeComponent, saveComponent } from "../lib/components.ts";
import { RARELY_WEEKS, type Ticked, haveAllUnticked, parseShopping, setCheckEvery, setHave, setItemRarely, setShopping, undoAdded, undoHave } from "../lib/usual-week.ts";
import { setTimesPerWeek } from "../lib/week.ts";
import { setPrepDone } from "../lib/prep-week.ts";
import { addFood, removeAdjustment, removeMeal, resetVersion, restoreMeal, scaleMeal, setAddedQty } from "../lib/adjustments.ts";

const TABLES = { ingredient: "ingredients", meal: "meals", version: "day_versions" } as const;
type Kind = keyof typeof TABLES;
const refresh = () => revalidatePath("/", "layout");

// Runs an action as one undoable step, named after this browser (a cookie set by app/undo-keys.tsx).
function journaled<A extends unknown[], R>(action: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
  return async (...args: A) => {
    const client = (await cookies()).get(UNDO_COOKIE)?.value ?? "";
    return (await undoable({ client }, () => action(...args))).value;
  };
}

// ⌘Z and ⇧⌘Z on the web, and the Undo button of a note: takes back this browser's latest change (or the one named),
// or makes it again. Says what it undid, or why it couldn't.
export async function undoAction(key: string | null, redo = false): Promise<{ label: string } | { error: string }> {
  const client = (await cookies()).get(UNDO_COOKIE)?.value ?? "";
  const target = key ?? latest(client, redo);
  if (!target) return { error: redo ? "Nothing to redo." : "Nothing to undo." };
  const result = undo(target, redo);
  refresh();
  return "error" in result ? { error: result.error } : { label: result.label };
}
const int = (f: FormData, k: string) => Number(f.get(k));
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

async function approve_(kind: Kind, id: number) {
  getDb().prepare(`UPDATE ${TABLES[kind]} SET status = 'approved' WHERE id = ?`).run(id);
  refresh();
}

// Only proposals can be rejected; approved things are removed from their own pages.
async function reject_(kind: Kind, id: number) {
  if (kind === "version") rejectVersion(id);
  else getDb().prepare(`DELETE FROM ${TABLES[kind]} WHERE id = ? AND status = 'proposed'`).run(id);
  refresh();
}

async function approveAll_() {
  const db = getDb();
  // Order matters: meals need approved ingredients to show real totals.
  for (const t of ["ingredients", "meals", "day_versions"]) db.prepare(`UPDATE ${t} SET status = 'approved' WHERE status = 'proposed'`).run();
  refresh();
}

export type GenerateState = { message: string } | null;

async function generate(fn: (request: string) => Promise<{ added: string[]; skipped: string[] }>, formData: FormData): Promise<GenerateState> {
  const request = str(formData, "request");
  if (!request) return { message: "Describe what you want first." };
  try {
    const r = await fn(request);
    refresh();
    return { message: `Proposed: ${r.added.join(", ") || "nothing"}.${r.skipped.length ? ` Skipped: ${r.skipped.join("; ")}.` : ""}` };
  } catch (e) {
    return { message: `Failed: ${(e as Error).message}` };
  }
}
async function generateIngredients_(_: GenerateState, f: FormData) {
  return generate(proposeIngredients, f);
}
async function generateMeal_(_: GenerateState, f: FormData) {
  return generate(proposeMeal, f);
}
async function generateLikes_(_: GenerateState, f: FormData) {
  return generate(proposeLikes, f);
}

async function deleteIngredient_(id: number) {
  const db = getDb();
  if (db.prepare("SELECT 1 FROM meal_items WHERE ingredient_id = ?").get(id)) return; // still used by a meal
  if (db.prepare("SELECT 1 FROM component_ingredients WHERE ingredient_id = ?").get(id)) return; // or by something made ahead
  db.prepare("DELETE FROM ingredients WHERE id = ?").run(id);
  refresh();
}

// Files an ingredient under a category, an area of the store, or both; whichever is left empty stays as it is.
async function placeIngredient_(f: FormData) {
  const category = str(f, "category"),
    area = cleanAisle(str(f, "area"));
  const areas = [...Object.keys(getAisleContents()), ...SECTIONS, HOMEMADE];
  if ((CATEGORIES as readonly string[]).includes(category)) getDb().prepare("UPDATE ingredients SET category = ? WHERE id = ?").run(category, int(f, "ingredient"));
  if (areas.includes(area)) getDb().prepare("UPDATE ingredients SET aisle = ? WHERE id = ?").run(area, int(f, "ingredient"));
  refresh();
}

// Meals
async function setMealOccasional_(id: number, occasional: boolean) {
  getDb()
    .prepare("UPDATE meals SET occasional = ? WHERE id = ?")
    .run(occasional ? 1 : 0, id);
  refresh();
}
async function createMeal_(f: FormData) {
  const name = str(f, "name");
  if (name) {
    getDb()
      .prepare("INSERT OR IGNORE INTO meals (name, typical_slot, status, occasional) VALUES (?, ?, 'approved', ?)")
      .run(name, str(f, "slot"), str(f, "occasional") === "1" ? 1 : 0);
  }
  refresh();
}
async function setMealItem_(f: FormData) {
  const qty = Number(f.get("qty"));
  if (!(qty > 0)) return;
  getDb().prepare("INSERT OR REPLACE INTO meal_items (meal_id, ingredient_id, qty) VALUES (?, ?, ?)").run(int(f, "meal"), int(f, "ingredient"), qty);
  refresh();
}
async function removeMealItem_(mealId: number, ingredientId: number) {
  getDb().prepare("DELETE FROM meal_items WHERE meal_id = ? AND ingredient_id = ?").run(mealId, ingredientId);
  refresh();
}
async function deleteMeal_(id: number) {
  const db = getDb();
  if (db.prepare("SELECT 1 FROM slot_options WHERE meal_id = ?").get(id)) return; // still used by a day
  db.prepare("DELETE FROM meals WHERE id = ?").run(id);
  refresh();
}

// Runs a change to a version. A stale page or a bad form value shows up as a message on the page instead of an error screen.
function change(f: FormData, run: (versionId: number) => void) {
  const { goal } = parseVersionKey({ goal: str(f, "goal") });
  let error: string | undefined;
  try {
    run(createVersion(getOnlyDay().id, goal));
  } catch (e) {
    error = (e as Error).message;
  }
  refresh();
  if (error) redirect(`/days/${getOnlyDay().id}?goal=${goal}&error=${encodeURIComponent(error)}`);
}

const backTo = (goal: string, extra: string) => `/days/${getOnlyDay().id}?goal=${goal}&${extra}`;

// Ask for a fix: focused on one nutrient when the form names one, otherwise for everything. It waits on Review.
async function proposeFix_(f: FormData) {
  const { goal } = parseVersionKey({ goal: str(f, "goal") });
  const nutrient = NUTRIENTS.find((n) => n.key === str(f, "nutrient"))?.key;
  const id = createFixProposal(createVersion(getOnlyDay().id, goal), nutrient ? [nutrient] : null);
  refresh();
  redirect(id ? "/review" : backTo(goal, "notice=nochange"));
}

// Refit every other version, starting from this one's changes.
async function proposeForAll_(f: FormData) {
  const { goal } = parseVersionKey({ goal: str(f, "goal") });
  const ids = createMatchAllProposals(createVersion(getOnlyDay().id, goal));
  refresh();
  redirect(ids.length ? "/review" : backTo(goal, "notice=nochange"));
}

// One suggestion per version that can be improved, from the base day and your liked foods.
async function proposeAllVersions_() {
  const ids = createFixAllProposals();
  refresh();
  redirect(ids.length ? "/review" : `/days/${getOnlyDay().id}?view=base&notice=nochange`);
}

async function acceptSuggestion_(id: number) {
  const error = acceptProposal(id);
  refresh();
  redirect(error ? `/review?error=${encodeURIComponent(error)}` : "/review");
}
async function dismissSuggestion_(id: number) {
  dismissProposal(id);
  refresh();
}

// The Targets page form: a checkbox and an optional limit per nutrient.
async function saveTolerance_(f: FormData) {
  const key = NUTRIENTS.find((n) => n.key === str(f, "nutrient"))?.key;
  const upTo = str(f, "upTo") === "" ? null : Number(f.get("upTo"));
  const error = !key ? "That nutrient isn't known." : upTo !== null && !Number.isFinite(upTo) ? "The limit must be a number." : setTolerance(key, f.get("ok") === "on", upTo);
  refresh();
  redirect(error ? `/targets?error=${encodeURIComponent(error)}` : "/targets");
}

// Foods you like, per meal. The form names the meal by its slot name.
async function likeFoodAction_(f: FormData) {
  const error = likeFood(int(f, "ingredient"), str(f, "slot"));
  refresh();
  if (error) redirect(`/days/${getOnlyDay().id}?view=base&error=${encodeURIComponent(error)}`);
}
async function unlikeFoodAction_(ingredientId: number, slotName: string) {
  unlikeFood(ingredientId, slotName);
  refresh();
}
async function approveLikeAction_(ingredientId: number, slotName: string) {
  approveLike(ingredientId, slotName);
  refresh();
}
async function rejectLikeAction_(ingredientId: number, slotName: string) {
  rejectLike(ingredientId, slotName);
  refresh();
}

async function removeFromVersion_(f: FormData) {
  change(f, (v) => removeMeal(v, int(f, "option")));
}
async function restoreToVersion_(f: FormData) {
  change(f, (v) => restoreMeal(v, int(f, "option")));
}
async function scaleInVersion_(f: FormData) {
  change(f, (v) => scaleMeal(v, int(f, "option"), Number(f.get("factor"))));
}
async function resetVersionToBase_(f: FormData) {
  change(f, (v) => resetVersion(v));
}

// The food field is "i:<ingredient id>" or "m:<meal id>".
async function addFoodToVersion_(f: FormData) {
  change(f, (v) => {
    const [type, id] = str(f, "food").split(":");
    if (!id || (type !== "i" && type !== "m")) throw new Error("Choose a food to add.");
    addFood(v, int(f, "slot"), type === "i" ? { ingredientId: Number(id) } : { mealId: Number(id) }, Number(f.get("qty")));
  });
}
// A blank amount is refused rather than read as zero, which would remove the food; the remove button does that.
async function setAddedFoodQty_(f: FormData) {
  change(f, () => {
    if (str(f, "qty") === "") throw new Error("Enter an amount, or use remove to take the food out.");
    const qty = Number(f.get("qty"));
    if (!(qty > 0)) throw new Error("The quantity must be more than 0; use remove to take the food out.");
    setAddedQty(int(f, "adjustment"), qty);
  });
}
async function removeAddedFood_(f: FormData) {
  change(f, () => removeAdjustment(int(f, "adjustment")));
}

async function addSlot_(f: FormData) {
  const db = getDb();
  const day = getOnlyDay().id;
  const pos = (db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS p FROM day_slots WHERE day_id = ?").get(day) as { p: number }).p;
  if (str(f, "name")) db.prepare("INSERT INTO day_slots (day_id, name, position) VALUES (?, ?, ?)").run(day, str(f, "name"), pos);
  refresh();
}
async function removeSlot_(id: number) {
  getDb().prepare("DELETE FROM day_slots WHERE id = ?").run(id);
  refresh();
}
// part "new" starts another thing eaten in the same slot; a number adds a variation to that part.
async function addOption_(f: FormData) {
  const db = getDb();
  const slot = int(f, "slot");
  const requested = str(f, "part");
  const part =
    requested === "new" ? (db.prepare("SELECT COALESCE(MAX(part), -1) + 1 AS p FROM slot_options WHERE slot_id = ?").get(slot) as { p: number }).p : Number(requested || 0);
  const first = !db.prepare("SELECT 1 FROM slot_options WHERE slot_id = ? AND part = ?").get(slot, part);
  db.prepare("INSERT OR IGNORE INTO slot_options (slot_id, meal_id, is_planned, part) VALUES (?, ?, ?, ?)").run(slot, int(f, "meal"), first ? 1 : 0, part);
  refresh();
}
async function removeOption_(id: number) {
  const db = getDb();
  const opt = db.prepare("SELECT slot_id, part, is_planned FROM slot_options WHERE id = ?").get(id) as { slot_id: number; part: number; is_planned: number } | undefined;
  if (!opt) return;
  db.prepare("DELETE FROM slot_options WHERE id = ?").run(id);
  if (opt.is_planned) {
    db.prepare("UPDATE slot_options SET is_planned = 1 WHERE id = (SELECT MIN(id) FROM slot_options WHERE slot_id = ? AND part = ?)").run(opt.slot_id, opt.part);
  }
  // A part with nothing left is gone, and so is its name: the next part added may get the same number.
  if (!db.prepare("SELECT 1 FROM slot_options WHERE slot_id = ? AND part = ?").get(opt.slot_id, opt.part)) namePart(opt.slot_id, opt.part, "");
  refresh();
}
// What a part of a slot is called ("Sauce"), shown where the day's meals are listed.
async function renamePart_(slotId: number, part: number, name: string): Promise<string | void> {
  namePart(slotId, part, name);
  refresh();
}
// Returns a message when the name can't be used, nothing when it worked.
function renameUnique(table: "meals" | "ingredients", noun: string, id: number, name: string): string | void {
  const trimmed = name.trim();
  if (!trimmed) return `A ${noun} needs a name.`;
  const db = getDb();
  if (db.prepare(`SELECT 1 FROM ${table} WHERE name = ? AND id != ?`).get(trimmed, id)) return `There is already a ${noun} called “${trimmed}”.`;
  db.prepare(`UPDATE ${table} SET name = ? WHERE id = ?`).run(trimmed, id);
  refresh();
}
async function renameMeal_(id: number, name: string) {
  return renameUnique("meals", "meal", id, name);
}
async function setIngredientShopping_(id: number, f: FormData): Promise<void> {
  const parsed = parseShopping({ shopName: f.get("shopName"), rawPerCooked: f.get("rawPerCooked"), bought: f.get("bought") === "on" });
  if ("error" in parsed) throw new Error(parsed.error);
  setShopping(id, parsed);
  refresh();
}
async function renameIngredient_(id: number, name: string) {
  return renameUnique("ingredients", "ingredient", id, name);
}
// Slot names may repeat across days, so any non-empty name works.
async function renameSlot_(id: number, name: string): Promise<string | void> {
  const trimmed = name.trim();
  if (!trimmed) return "A slot needs a name.";
  const db = getDb();
  const before = db.prepare("SELECT name FROM day_slots WHERE id = ?").get(id) as { name: string } | undefined;
  db.prepare("UPDATE day_slots SET name = ? WHERE id = ?").run(trimmed, id);
  if (before) renameLikedSlot(before.name, trimmed);
  refresh();
}
async function moveSlot_(slotId: number, by: number) {
  const db = getDb();
  const slot = db.prepare("SELECT day_id FROM day_slots WHERE id = ?").get(slotId) as { day_id: number } | undefined;
  if (!slot) return;
  const ids = (db.prepare("SELECT id FROM day_slots WHERE day_id = ? ORDER BY position, id").all(slot.day_id) as { id: number }[]).map((r) => r.id);
  const from = ids.indexOf(slotId),
    to = from + by;
  if (to < 0 || to >= ids.length) return;
  ids.splice(to, 0, ids.splice(from, 1)[0]);
  const set = db.prepare("UPDATE day_slots SET position = ? WHERE id = ?");
  ids.forEach((id, index) => set.run(index, id));
  refresh();
}
// ids in the order they should appear
// Kitchen
async function addLocation_(f: FormData) {
  if (str(f, "name")) {
    getDb().prepare("INSERT INTO locations (parent_id, name, position) VALUES (NULL, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM locations))").run(str(f, "name"));
  }
  refresh();
}
async function renameLocation_(id: number, name: string) {
  const trimmed = name.trim();
  if (trimmed) getDb().prepare("UPDATE locations SET name = ? WHERE id = ?").run(trimmed, id);
  refresh();
}
// ids in the order they should appear
async function reorderLocations_(ids: number[]) {
  const set = getDb().prepare("UPDATE locations SET position = ? WHERE id = ?");
  ids.forEach((id, index) => set.run(index, id));
  refresh();
}
async function deleteLocation_(id: number) {
  getDb().prepare("DELETE FROM locations WHERE id = ?").run(id);
  refresh();
}
async function assignIngredient_(f: FormData) {
  // Placing something by hand also approves it if the AI had already proposed that spot.
  getDb()
    .prepare("INSERT INTO ingredient_locations (ingredient_id, location_id, status) VALUES (?, ?, 'approved') ON CONFLICT DO UPDATE SET status = 'approved'")
    .run(int(f, "ingredient"), int(f, "location"));
  refresh();
}
async function approvePlacement_(ingredientId: number, locationId: number) {
  getDb().prepare("UPDATE ingredient_locations SET status = 'approved' WHERE ingredient_id = ? AND location_id = ?").run(ingredientId, locationId);
  refresh();
}
async function approveAllPlacements_() {
  getDb().prepare("UPDATE ingredient_locations SET status = 'approved' WHERE status = 'proposed'").run();
  refresh();
}
async function rejectAllPlacements_() {
  getDb().prepare("DELETE FROM ingredient_locations WHERE status = 'proposed'").run();
  refresh();
}

async function placeIngredients_(): Promise<GenerateState> {
  try {
    const r = await proposePlacements([getOnlyDay().id]);
    refresh();
    if (r.ingredients === 0) return { message: r.alreadyPlaced ? `All ${r.alreadyPlaced} ingredients already have a place.` : "No ingredients to place." };
    const parts = [`Proposed ${r.placed} placement${r.placed === 1 ? "" : "s"} for ${r.ingredients} ingredient${r.ingredients === 1 ? "" : "s"}.`];
    if (r.alreadyPlaced) parts.push(`${r.alreadyPlaced} already had a place.`);
    if (r.unmatched.length) parts.push(`Ignored: ${r.unmatched.join("; ")}.`);
    return { message: parts.join(" ") };
  } catch (e) {
    return { message: `Failed: ${(e as Error).message}` };
  }
}
async function unassignIngredient_(ingredientId: number, locationId: number) {
  getDb().prepare("DELETE FROM ingredient_locations WHERE ingredient_id = ? AND location_id = ?").run(ingredientId, locationId);
  refresh();
}

// Targets: the calculators' profile, and the calories and macros it sets for every goal.
export type ProfileState = { message: string } | null;

async function saveProfile_(_: ProfileState, form: FormData): Promise<ProfileState> {
  const parsed = parseProfile(form);
  if ("error" in parsed) return { message: parsed.error };
  const p = parsed.profile;
  try {
    for (const g of GOALS) planTargets(p, g.value); // refuses a calorie goal under 1200 before anything is saved
  } catch (e) {
    return { message: (e as Error).message };
  }
  getDb()
    .prepare(
      `INSERT INTO profile (id, age, sex, height_cm, weight_kg, workout_days) VALUES (1, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET age = excluded.age, sex = excluded.sex, height_cm = excluded.height_cm, weight_kg = excluded.weight_kg,
       workout_days = excluded.workout_days`,
    )
    .run(p.age, p.sex, p.heightCm, p.weightKg, p.workoutDays);
  saveGoalTargets(p);
  refresh();
  return null;
}

async function addShoppingItem_(f: FormData) {
  const change = parseChange({ name: str(f, "name"), qty: str(f, "qty"), aisle: str(f, "aisle"), meals: pickedReasons(f) }, { needsName: true });
  if ("error" in change) return; // the name field is required, so only a blank name gets here
  addAndLookUp({ ...change, name: change.name! });
  refresh();
}

// Server actions can be called with anything, so the change is checked like any other outside input.
async function changeShoppingItem_(id: number, input: ItemChange) {
  const change = parseChange(input, { needsName: false });
  if ("error" in change) return;
  updateItem(id, change);
  refresh();
}

async function setShoppingAisle_(id: number, f: FormData) {
  const change = parseChange({ aisle: str(f, "aisle") }, { needsName: false });
  if ("error" in change) return;
  updateItem(id, change);
  refresh();
}

// The reason picker: the ticked reasons plus any new ones typed in ("Stuffing, Roast chicken" is two reasons).
const pickedReasons = (f: FormData) => [...f.getAll("meals").map(String), ...str(f, "newMeals").split(",")].map((m) => m.trim()).filter(Boolean);

async function removeShoppingItem_(id: number) {
  removeItem(id);
  refresh();
}

async function clearShoppingDone_() {
  clearDone();
  refresh();
}

// A reason chip above the list: switches that reason's items off for this trip, or back on.
async function toggleShoppingReason_(reason: string) {
  const hidden = getHidden();
  setHidden(hidden.includes(reason) ? hidden.filter((h) => h !== reason) : [...hidden, reason]);
  refresh();
}

// Recipes
// The meal's page sends its whole recipe: lines with no text and sections with no title are dropped (that's how they're removed).
async function saveRecipeForm_(id: number, f: FormData) {
  const all = (key: string) => f.getAll(key).map(String);
  const texts = all("ingredientText"),
    buys = all("ingredientBuy"),
    groups = all("ingredientGroup");
  const titles = all("sectionTitle"),
    bodies = all("sectionBody");
  const lines = (text: string) => text.replace(/\r\n/g, "\n"); // a browser sends text boxes with \r\n line ends
  const meal = getDb().prepare("SELECT name FROM meals WHERE id = ?").get(id) as { name: string } | undefined;
  if (!meal) redirect("/meals");
  const recipe = parseRecipe({
    name: meal.name,
    summary: lines(str(f, "summary")),
    serves: str(f, "serves"),
    activeTime: str(f, "activeTime"),
    totalTime: str(f, "totalTime"),
    tags: str(f, "tags").split(","),
    ingredients: texts.map((text, i) => ({ text, buy: buys[i] ?? "", group: groups[i] ?? "" })).filter((i) => i.text.trim()),
    sections: titles.map((title, i) => ({ title, body: lines(bodies[i] ?? "") })).filter((s) => s.title.trim()),
  });
  const back = (error: string) => redirect(`/meals/${id}?edit=1&error=${encodeURIComponent(error)}`);
  if ("error" in recipe) return back(recipe.error);
  try {
    saveRecipe(recipe, id);
  } catch (e) {
    return back((e as Error).message);
  }
  refresh();
  redirect(`/meals/${id}`);
}

// The Supplements page form. A nutrient left empty adds nothing.
async function saveSupplementForm_(id: number | null, f: FormData) {
  const nutrients = Object.fromEntries(NUTRIENTS.flatMap((n) => (str(f, `n:${n.key}`) === "" ? [] : [[n.key, Number(f.get(`n:${n.key}`))]])));
  const supplement = parseSupplement({
    name: str(f, "name"),
    product: str(f, "product"),
    amount: str(f, "amount"),
    perDay: Number(f.get("perDay") ?? 1),
    time: str(f, "time"),
    withFood: f.get("withFood") === "on",
    note: str(f, "note"),
    status: str(f, "status"),
    reason: str(f, "reason"),
    nutrients,
  });
  let error = "error" in supplement ? supplement.error : null;
  if (!("error" in supplement)) {
    try {
      saveSupplement(supplement, id ?? undefined);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  refresh();
  const back = new URLSearchParams({ ...(error && id !== null ? { edit: String(id) } : {}), ...(error ? { error } : {}) });
  redirect(`/supplements${back.size ? `?${back}` : ""}`);
}

// A change made in the list itself. Returns what was wrong, if anything.
async function changeSupplementInPlace_(id: number, change: Record<string, unknown>): Promise<string | void> {
  const result = changeSupplement(id, change);
  if ("error" in result) return result.error;
  refresh();
}

async function deleteSupplement_(id: number) {
  removeSupplement(id);
  refresh();
  redirect("/supplements");
}

// Ticks a task of the week's prep, or takes the tick back.
async function tickPrep_(week: string, key: string, done: boolean): Promise<string | void> {
  try {
    setPrepDone(week, key, done);
  } catch (e) {
    return (e as Error).message;
  } finally {
    refresh();
  }
}

// The component form on the Prep page: its fields, then one row per ingredient line and per meal it's in. Rows left
// empty are dropped. A component without an id is new.
async function saveComponentForm_(f: FormData) {
  const optional = (k: string) => (str(f, k) === "" ? null : Number(f.get(k)));
  const ids = f.getAll("ingredientId").map(String),
    qtys = f.getAll("ingredientQty").map(String);
  const meals = f.getAll("mealId").map(String),
    servings = f.getAll("mealServings").map(String);
  const input = parseComponent({
    name: str(f, "name"),
    kind: str(f, "kind"),
    method: str(f, "method"),
    scales: str(f, "scales") !== "0",
    batchServings: optional("batchServings"),
    perContainer: optional("perContainer"),
    container: str(f, "container") || "container",
    makesIngredientId: optional("makesIngredientId"),
    keepsDays: optional("keepsDays") ?? 0,
    freezes: f.get("freezes") === "on",
    ovenF: optional("ovenF"),
    minutes: optional("minutes"),
    recipeId: optional("recipeId"),
    ingredients: ids.flatMap((id, i) => (id && qtys[i] ? [{ ingredientId: Number(id), qty: Number(qtys[i]) }] : [])),
    meals: meals.flatMap((id, i) => (id ? [{ mealId: Number(id), servings: servings[i] ? Number(servings[i]) : 1 }] : [])),
  });
  const id = str(f, "id") === "" ? undefined : int(f, "id");
  let error = "error" in input ? input.error : null;
  if (!("error" in input)) {
    try {
      saveComponent(input, id);
    } catch (e) {
      error = (e as Error).message;
    }
  }
  refresh();
  redirect(error ? `/prep?${new URLSearchParams({ error, ...(id ? { edit: String(id) } : {}) })}#edit` : "/prep");
}

async function removeComponentAction_(id: number) {
  removeComponent(id);
  refresh();
  redirect("/prep");
}

// How many times a week an option of the base day is eaten; empty gives it back an equal share of its part.
async function setTimesAction_(optionId: number, f: FormData) {
  const text = str(f, "times");
  const times = text === "" ? null : Number(text);
  if (times !== null && !Number.isFinite(times)) return;
  try {
    setTimesPerWeek(optionId, times);
  } catch {
    return;
  }
  refresh();
}

// The usual week on the shopping page: tick an ingredient as at home, or put it on the list for its meals.
async function setHaveAction_(week: string, ingredientId: number, have: boolean) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) return;
  setHave(week, ingredientId, have);
  refresh();
}

// "Add all unticked": every unticked item due this week, in one go. Returns the new items' ids for Undo, or what went wrong.
async function addAllUsualAction_(week: string): Promise<{ ids: number[]; undo: string | null } | { error: string }> {
  try {
    const ids = addAllAndLookUp(week).map((i) => i.id);
    refresh();
    return { ids, undo: currentUndoKey() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function undoAddAllAction(ids: number[]) {
  undoAdded(ids.filter((id) => Number.isInteger(id) && id > 0));
  refresh();
}

// "Have the rest": ticks every undecided item of the weekly check as at home, with what it ticked for Undo.
async function haveAllUsualAction_(week: string): Promise<{ ticked: Ticked; undo: string | null } | { error: string }> {
  try {
    const ticked = haveAllUnticked(week);
    refresh();
    return { ticked, undo: currentUndoKey() };
  } catch (e) {
    return { error: (e as Error).message };
  }
}

export async function undoHaveAllAction(week: string, ticked: Ticked) {
  const ok = (ids: unknown) => (Array.isArray(ids) ? ids.filter((id) => Number.isInteger(id) && id > 0) : []);
  undoHave(week, { ingredientIds: ok(ticked?.ingredientIds), stapleIds: ok(ticked?.stapleIds) });
  refresh();
}

// "Rarely runs out": checked every RARELY_WEEKS weeks instead of every week, or back to every week.
async function setRarelyAction_(ingredientId: number, rarely: boolean) {
  try {
    setCheckEvery(ingredientId, rarely ? RARELY_WEEKS : 1);
  } catch {
    return;
  }
  refresh();
  return currentUndoKey();
}

async function addUsualToList_(ingredientId: number, name: string, qty: string, mealIds: number[]) {
  const change = parseChange({ name, qty, mealIds, ingredientId }, { needsName: true });
  if ("error" in change) return;
  addAndLookUp({ ...change, name: change.name! });
  refresh();
}

// Staples (lib/staples.ts) on the shopping page's usual week: tick, add, "rarely runs out", and keeping the list.
async function setStapleHaveAction_(week: string, id: number, have: boolean) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) return;
  try {
    setStapleHave(week, id, have);
  } catch {
    return;
  }
  refresh();
}

async function addStapleToListAction_(id: number) {
  try {
    addStapleAndLookUp(id);
  } catch {
    return;
  }
  refresh();
}

async function setStapleRarelyAction_(id: number, rarely: boolean) {
  try {
    setStapleCheckEvery(id, rarely ? RARELY_WEEKS : 1);
  } catch {
    return;
  }
  refresh();
  return currentUndoKey();
}

// From the To buy list: what the item was added for (its ingredient or kept staple).
async function setItemRarelyAction_(itemId: number, rarely: boolean) {
  try {
    setItemRarely(itemId, rarely);
  } catch {
    return;
  }
  refresh();
  return currentUndoKey();
}

const stapleFields = (form: FormData) => ({ name: form.get("name") ?? undefined, group: form.get("group") ?? undefined, buy: form.get("buy") ?? undefined });

async function addStapleAction_(form: FormData) {
  const change = parseStaple(stapleFields(form), { needsName: true });
  if ("error" in change) return;
  addStaple({ ...change, name: change.name!, status: "kept" });
  refresh();
}

async function saveStapleAction_(id: number, form: FormData) {
  const change = parseStaple(stapleFields(form));
  if ("error" in change) return;
  updateStaple(id, change);
  refresh();
}

async function removeStapleAction_(id: number) {
  removeStaple(id);
  refresh();
}

async function setStapleStatusAction_(id: number, status: StapleStatus) {
  updateStaple(id, { status });
  refresh();
}

async function settleSuggestionsAction_(to: "kept" | "dropped") {
  settleSuggestions(to);
  refresh();
}

// Every change above is recorded so it can be undone (lib/undo.ts): ⌘Z on the web, and the Undo notes.
export const approve = journaled(approve_);
export const reject = journaled(reject_);
export const approveAll = journaled(approveAll_);
export const generateIngredients = journaled(generateIngredients_);
export const generateMeal = journaled(generateMeal_);
export const generateLikes = journaled(generateLikes_);
export const deleteIngredient = journaled(deleteIngredient_);
export const placeIngredient = journaled(placeIngredient_);
export const setMealOccasional = journaled(setMealOccasional_);
export const createMeal = journaled(createMeal_);
export const setMealItem = journaled(setMealItem_);
export const removeMealItem = journaled(removeMealItem_);
export const deleteMeal = journaled(deleteMeal_);
export const proposeFix = journaled(proposeFix_);
export const proposeForAll = journaled(proposeForAll_);
export const proposeAllVersions = journaled(proposeAllVersions_);
export const acceptSuggestion = journaled(acceptSuggestion_);
export const dismissSuggestion = journaled(dismissSuggestion_);
export const saveTolerance = journaled(saveTolerance_);
export const likeFoodAction = journaled(likeFoodAction_);
export const unlikeFoodAction = journaled(unlikeFoodAction_);
export const approveLikeAction = journaled(approveLikeAction_);
export const rejectLikeAction = journaled(rejectLikeAction_);
export const removeFromVersion = journaled(removeFromVersion_);
export const restoreToVersion = journaled(restoreToVersion_);
export const scaleInVersion = journaled(scaleInVersion_);
export const resetVersionToBase = journaled(resetVersionToBase_);
export const addFoodToVersion = journaled(addFoodToVersion_);
export const setAddedFoodQty = journaled(setAddedFoodQty_);
export const removeAddedFood = journaled(removeAddedFood_);
export const addSlot = journaled(addSlot_);
export const removeSlot = journaled(removeSlot_);
export const addOption = journaled(addOption_);
export const removeOption = journaled(removeOption_);
export const renamePart = journaled(renamePart_);
export const renameMeal = journaled(renameMeal_);
export const setIngredientShopping = journaled(setIngredientShopping_);
export const renameIngredient = journaled(renameIngredient_);
export const renameSlot = journaled(renameSlot_);
export const moveSlot = journaled(moveSlot_);
export const addLocation = journaled(addLocation_);
export const renameLocation = journaled(renameLocation_);
export const reorderLocations = journaled(reorderLocations_);
export const deleteLocation = journaled(deleteLocation_);
export const assignIngredient = journaled(assignIngredient_);
export const approvePlacement = journaled(approvePlacement_);
export const approveAllPlacements = journaled(approveAllPlacements_);
export const rejectAllPlacements = journaled(rejectAllPlacements_);
export const placeIngredients = journaled(placeIngredients_);
export const unassignIngredient = journaled(unassignIngredient_);
export const saveProfile = journaled(saveProfile_);
export const addShoppingItem = journaled(addShoppingItem_);
export const changeShoppingItem = journaled(changeShoppingItem_);
export const setShoppingAisle = journaled(setShoppingAisle_);
export const removeShoppingItem = journaled(removeShoppingItem_);
export const clearShoppingDone = journaled(clearShoppingDone_);
export const toggleShoppingReason = journaled(toggleShoppingReason_);
export const saveRecipeForm = journaled(saveRecipeForm_);
export const saveSupplementForm = journaled(saveSupplementForm_);
export const changeSupplementInPlace = journaled(changeSupplementInPlace_);
export const deleteSupplement = journaled(deleteSupplement_);
export const tickPrep = journaled(tickPrep_);
export const saveComponentForm = journaled(saveComponentForm_);
export const removeComponentAction = journaled(removeComponentAction_);
export const setTimesAction = journaled(setTimesAction_);
export const setHaveAction = journaled(setHaveAction_);
export const addAllUsualAction = journaled(addAllUsualAction_);
export const haveAllUsualAction = journaled(haveAllUsualAction_);
export const setRarelyAction = journaled(setRarelyAction_);
export const addUsualToList = journaled(addUsualToList_);
export const setStapleHaveAction = journaled(setStapleHaveAction_);
export const addStapleToListAction = journaled(addStapleToListAction_);
export const setStapleRarelyAction = journaled(setStapleRarelyAction_);
export const setItemRarelyAction = journaled(setItemRarelyAction_);
export const addStapleAction = journaled(addStapleAction_);
export const saveStapleAction = journaled(saveStapleAction_);
export const removeStapleAction = journaled(removeStapleAction_);
export const setStapleStatusAction = journaled(setStapleStatusAction_);
export const settleSuggestionsAction = journaled(settleSuggestionsAction_);
