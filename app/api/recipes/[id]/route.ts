// One meal's recipe, by the meal's id: GET returns it whole (each ingredient line also as `shown` when a US amount is added for display, and `layout`, the recipe laid out for reading, lib/recipe-view.ts), PUT replaces it (same shape; a new name renames the meal).
import { recipeLayout } from "../../../../lib/recipe-view.ts";
import { getRecipe, mealLinks, parseRecipe, saveRecipe } from "../../../../lib/recipes.ts";
import { undoableRoute } from "../../../../lib/undo.ts";
import { hintGrams } from "../../../../lib/units.ts";

type Context = { params: Promise<{ id: string }> };
const notFound = () => Response.json({ error: "No meal with that id." }, { status: 404 });

export async function GET(_: Request, { params }: Context) {
  const recipe = getRecipe(Number((await params).id));
  if (!recipe) return notFound();
  // shown: the line with the US amount its grams are close to, for showing; text stays as written and is what PUT takes.
  const shown = (text: string) => (hintGrams(text) !== text ? { shown: hintGrams(text) } : {});
  return Response.json({ ...recipe, ingredients: recipe.ingredients.map((i) => ({ ...i, ...shown(i.text) })), layout: recipeLayout(recipe, mealLinks()) });
}

export const PUT = undoableRoute(async (request: Request, { params }: Context) => {
  const id = Number((await params).id);
  if (!getRecipe(id)) return notFound();
  const recipe = parseRecipe(await request.json().catch(() => null));
  if ("error" in recipe) return Response.json(recipe, { status: 400 });
  try {
    return Response.json(saveRecipe(recipe, id));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 409 });
  }
});
