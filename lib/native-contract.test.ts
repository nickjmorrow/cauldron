import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";

// The iPhone, Watch and Mac apps decode the API's JSON into Swift structs, and a struct's non-optional field must be in
// every answer or the whole decode fails (the app then can't show the screen at all). This reads those fields from
// the Swift source and checks each API answer the apps read still has them, so renaming or removing one fails here
// before an older installed app breaks. Adding fields is always safe. Own database, made-up data only.
const FILE = "data/test-native-contract.db";
process.env.CAULDRON_DB = FILE;
const { getDb } = await import("./db.ts");
const { parseComponent, saveComponent } = await import("./components.ts");
const { getOnlyDay } = await import("./queries.ts");
const { addItem } = await import("./shopping.ts");
const { parseSupplement, saveSupplement } = await import("./supplements.ts");
const prepRoute = await import("../app/api/prep/week/route.ts");
const usualRoute = await import("../app/api/shopping/usual/route.ts");
const supplementsRoute = await import("../app/api/supplements/route.ts");
const shoppingRoute = await import("../app/api/shopping/route.ts");
const recipeRoute = await import("../app/api/recipes/[id]/route.ts");
const { parseRecipe, saveRecipe } = await import("./recipes.ts");
const staplesRoute = await import("../app/api/staples/route.ts");
const guideRoute = await import("../app/api/prep/guide/route.ts");
const { saveTool } = await import("./equipment.ts");
const { addStaple } = await import("./staples.ts");

test.after(() => {
  for (const ext of ["", "-wal", "-shm"]) rmSync(FILE + ext, { force: true });
});

// Every `struct Name: …Codable…` (or Decodable) in these files, with the names of its stored non-optional fields.
function requiredFields(...files: string[]): Map<string, string[]> {
  const structs = new Map<string, string[]>();
  for (const file of files) {
    let current: string | null = null;
    let depth = 0;
    for (const line of readFileSync(new URL(`../apple/${file}`, import.meta.url), "utf8").split("\n")) {
      const header = line.match(/^\s*struct (\w+): [^{]*\b(Codable|Decodable)\b[^{]*\{(.*)$/);
      // One-line structs, nested or not: `struct MealRef: Codable, Hashable { var id: Int; var name: String }`.
      if (header?.[3].includes("}")) {
        structs.set(
          header[1],
          [...header[3].matchAll(/var (\w+): ([^;}=]+)/g)].filter((m) => !m[2].trim().endsWith("?")).map((m) => m[1]),
        );
        continue;
      }
      if (header && current === null) {
        current = header[1];
        depth = 1;
        structs.set(current, []);
        continue;
      }
      if (current === null) continue;
      const stored = depth === 1 && line.match(/^\s*var (\w+): ([^={]+?)(\s*=.*)?$/);
      if (stored && !stored[2].trim().endsWith("?")) structs.get(current)!.push(stored[1]);
      depth += (line.match(/\{/g) ?? []).length - (line.match(/\}/g) ?? []).length;
      if (depth <= 0) current = null;
    }
  }
  return structs;
}

const fields = requiredFields("Planner/Planner.swift", "Planner/Recipe.swift", "Planner/Staples.swift", "Planner/PrepGuide.swift", "Shared/Models.swift");
const has = (struct: string, objects: unknown[]) => {
  const needed = fields.get(struct);
  assert.ok(needed && needed.length > 0, `found ${struct}'s fields in the Swift source`);
  assert.ok(objects.length > 0, `the answer has at least one ${struct} to check`);
  for (const o of objects) for (const f of needed) assert.ok(f in (o as object), `${struct}.${f} is in the API's answer (the apps can't decode it without)`);
};
const json = async (r: Response) => (await r.json()) as Record<string, any>;

// Made-up data: one meal eaten every day, made ahead as a component, one supplement, one shopping item.
const db = getDb();
const id = (sql: string, ...args: (string | number)[]) => Number(db.prepare(sql).run(...args).lastInsertRowid);
const oats = id("INSERT INTO ingredients (name, serving, status, aisle) VALUES ('Rolled oats', '100 g', 'approved', '7')");
const porridge = id("INSERT INTO meals (name, status) VALUES ('Porridge', 'approved')");
db.prepare("INSERT INTO meal_items (meal_id, ingredient_id, qty) VALUES (?, ?, 0.6)").run(porridge, oats);
const breakfast = id("INSERT INTO day_slots (day_id, name, position) VALUES (?, 'Breakfast', 0)", getOnlyDay().id);
db.prepare("INSERT INTO slot_options (slot_id, meal_id, part) VALUES (?, ?, 0)").run(breakfast, porridge);
const component = parseComponent({
  name: "Porridge jars",
  kind: "other",
  method: "fill_jars",
  perContainer: 1,
  container: "jar",
  keepsDays: 4,
  ingredients: [{ ingredientId: oats, qty: 0.6 }],
  meals: [{ mealId: porridge, servings: 1 }],
});
if ("error" in component) throw new Error(component.error);
saveComponent(component);
const supplement = parseSupplement({ name: "Vitamin C", amount: "500 mg", status: "taking" });
if ("error" in supplement) throw new Error(supplement.error);
saveSupplement(supplement);
addItem({ name: "Lemons", qty: "2" });
const eggs = id("INSERT INTO meals (name, status, fresh_minutes, fresh_note) VALUES ('Eggs', 'approved', 6, 'Fry them.')");
db.prepare("INSERT INTO slot_options (slot_id, meal_id, part) VALUES (?, ?, 1)").run(breakfast, eggs);
const recipe = parseRecipe({
  name: "Porridge",
  ingredients: [{ text: "60 g oats" }],
  summary: "Warm and quick.",
  sections: [
    { title: "Instructions", body: "- **Stir.** 2 min, until thick.\n  - Often." },
    { title: "Notes", body: "- Good cold too." },
  ],
});
if ("error" in recipe) throw new Error(recipe.error);
saveRecipe(recipe, porridge);

test("prep (GET /api/prep/week) has every field the apps need", async () => {
  const week = await json(await prepRoute.GET(new Request("http://test/api/prep/week")));
  has("PrepWeek", [week]);
  has("PrepDay", week.days);
  has(
    "PrepTask",
    week.days.flatMap((d: any) => d.tasks),
  );
  has(
    "PrepGroup",
    week.days.flatMap((d: any) => d.groups),
  );
  has("PrepStanding", [week.standing]);
  has("OnTheDayMeal", week.standing.onTheDay);
  has("PrepGroup", week.standing.groups);
  has(
    "PrepTask",
    week.standing.groups.flatMap((g: any) => g.tasks),
  );
});

test("the prep guide (GET /api/prep/guide) has every field the apps need", async () => {
  const pot = saveTool({ name: "Saucepan", product: "", owned: true, note: "" });
  db.prepare("INSERT INTO component_tools (component_id, equipment_id) SELECT id, ? FROM components").run(pot);
  db.prepare("INSERT INTO meal_tools (meal_id, equipment_id) VALUES (?, ?)").run(porridge, pot);
  const guide = await json(await guideRoute.GET());
  has("PrepGuide", [guide]);
  has("GuideSlot", guide.slots);
  has(
    "GuideMeal",
    guide.slots.flatMap((s: any) => s.meals),
  );
  has("GuideComponent", guide.components);
  has("GuideTool", guide.tools);
  has("ToolRef", [...guide.components.flatMap((c: any) => c.tools), ...guide.slots.flatMap((s: any) => s.meals.flatMap((m: any) => m.tools))]);
  has(
    "PrepTask",
    (await json(await prepRoute.GET(new Request("http://test/api/prep/week")))).days.flatMap((d: any) => d.tasks),
  );
});

test("the usual week (GET /api/shopping/usual) has every field the apps need", async () => {
  addStaple({ name: "Sparkling water", group: "For hosting", buy: "1 case" });
  addStaple({ name: "Capers", group: "Pantry", status: "suggested", reason: "quick sauces" });
  const usual = await json(await usualRoute.GET());
  assert.ok(usual.groups.some((g: any) => g.items.some((i: any) => i.stapleId)));
  has("Staple", usual.suggested);
  has("UsualWeek", [usual]);
  has("UsualGroup", usual.groups);
  has(
    "UsualItem",
    usual.groups.flatMap((g: any) => g.items),
  );
  has(
    "MealRef",
    usual.groups.flatMap((g: any) => g.items.flatMap((i: any) => i.meals)),
  );
});

test("staples (GET /api/staples) have every field the apps need", async () => {
  const { staples } = await json(await staplesRoute.GET());
  assert.ok(staples.length >= 2);
  has("Staple", staples);
});

test("supplements (GET /api/supplements) have every field the apps need", async () => {
  has("Supplement", (await json(await supplementsRoute.GET())).supplements);
});

test("the shopping list (GET /api/shopping) has every field the apps need", async () => {
  const list = await json(await shoppingRoute.GET());
  has("ShoppingList", [list]);
  has("ItemGroup", list.groups);
  has(
    "Item",
    list.groups.flatMap((g: any) => g.items),
  );
});

test("a recipe (GET /api/recipes/<id>), opened from a prep step, has every field the apps need", async () => {
  const task = (await json(await prepRoute.GET(new Request("http://test/api/prep/week")))).days[0].tasks[0];
  assert.equal(task.recipeId, porridge);
  const answer = await json(await recipeRoute.GET(new Request("http://x"), { params: Promise.resolve({ id: String(task.recipeId) }) }));
  has("Recipe", [answer]);
  has("RecipeLine", answer.ingredients);
  has("RecipePart", answer.sections);
  const { layout } = answer;
  has("RecipeLayout", [layout]);
  has("LayoutLine", [...layout.summary, ...layout.blocks.flatMap((b: any) => [...b.lines, ...b.steps.flatMap((s: any) => s.notes)])]);
  has("LayoutGroup", layout.ingredients);
  const ingredients = layout.ingredients.flatMap((g: any) => g.lines);
  has("LayoutIngredient", ingredients);
  has("LayoutBlock", layout.blocks);
  has(
    "LayoutStep",
    layout.blocks.flatMap((b: any) => b.steps),
  );
  has(
    "LayoutRun",
    ingredients.flatMap((i: any) => i.runs),
  );
});

test("a recipe line whose grams are close to a US amount also comes as shown, with text as written", async () => {
  const stew = db.prepare("INSERT INTO meals (name) VALUES ('Stew')").run().lastInsertRowid as number;
  const written = parseRecipe({ name: "Stew", ingredients: [{ text: "454 g beef" }, { text: "60 g carrots" }], sections: [] });
  if ("error" in written) throw new Error(written.error);
  saveRecipe(written, stew);
  const answer = await json(await recipeRoute.GET(new Request("http://x"), { params: Promise.resolve({ id: String(stew) }) }));
  assert.deepEqual(
    answer.ingredients.map((i: { text: string; shown?: string }) => [i.text, i.shown]),
    [
      ["454 g beef", "454 g (~1 lb) beef"],
      ["60 g carrots", undefined],
    ],
  );
});

test("the field reader finds what it should", () => {
  assert.deepEqual(fields.get("MealRef"), ["id", "name"]);
  assert.ok(fields.get("PrepTask")!.includes("key") && !fields.get("PrepTask")!.includes("group"), "optional fields aren't required");
  assert.ok(fields.get("Item")!.includes("qty"), "a field with a default value is still required by a synthesized decoder");
});
