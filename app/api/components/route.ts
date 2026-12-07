// Components: what's made ahead for typical meals (lib/components.ts). No authentication: see the README on running
// behind a VPN. GET lists them with how much the usual week eats and any problems; POST adds one
// ({name, kind, method, scales, batchServings, perContainer, container, makesIngredientId, keepsDays, freezes, ovenF,
// minutes, ingredients: [{ingredientId, qty}], meals: [{mealId, servings}], recipeId}) and returns it. recipeId (optional):
// the meal whose recipe says how it's made, when that isn't the only meal with a recipe among those it's in.
import { listComponents, parseComponent, saveComponent } from "../../../lib/components.ts";
import { undoableRoute } from "../../../lib/undo.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ components: listComponents() });
}

export const POST = undoableRoute(async (request: Request) => {
  const input = parseComponent(await request.json().catch(() => null));
  if ("error" in input) return Response.json(input, { status: 400 });
  try {
    const id = saveComponent(input);
    return Response.json(
      listComponents().find((c) => c.id === id),
      { status: 201 },
    );
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
});
