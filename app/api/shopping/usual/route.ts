// The usual week (lib/usual-week.ts): everything the typical meals use in a week, by aisle, with what's ticked as at
// home this week and what's already on the list. No authentication: see the README on running behind a VPN.
// GET returns it; PUT ticks one ingredient as at home or not ({"week": "YYYY-MM-DD", "ingredientId": 3, "have": true})
// and returns it again. To put one on the list, POST /api/shopping with its name, qty, mealIds and ingredientId.
import { parseHave, setHave, usualWeek } from "../../../../lib/usual-week.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(usualWeek());
}

export async function PUT(request: Request) {
  const tick = parseHave(await request.json().catch(() => null));
  if ("error" in tick) return Response.json(tick, { status: 400 });
  try {
    setHave(tick.week, tick.ingredientId, tick.have);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 404 });
  }
  return Response.json(usualWeek());
}
