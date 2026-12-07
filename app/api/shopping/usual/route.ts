// The usual week (lib/usual-week.ts): everything the typical meals use in a week, by aisle, with what's ticked as at
// home this week and what's already on the list; what rarely runs out and isn't due this week is in "rarely".
// No authentication: see the README on running behind a VPN.
// GET returns it. PUT ticks one ingredient as at home or not ({"week": "YYYY-MM-DD", "ingredientId": 3, "have": true})
// or sets how many weeks apart it's checked ({"ingredientId": 3, "checkEvery": 4}), and returns it again.
// POST {"action": "addAll", "week": "YYYY-MM-DD"} puts every unticked item due this week on the list in one go and
// returns {added: [ids], count, usual}; POST {"action": "undoAdd", "ids": [...]} takes those back ({removed, usual}).
// POST {"action": "haveAll", "week"} ticks every one of them as at home instead and returns {ticked: {ingredientIds,
// stapleIds}, usual}; POST {"action": "undoHave", "week", "ticked": {...}} takes those ticks back ({removed, usual}).
// POST {"action": "reset", "week", "what"}: the Reset menu (lib/usual-week.ts resetWeek). what is "have" (this week's
// at-home ticks taken back), "rarelyNow" (waiting "Rarely runs out" items due this week, mark kept), "unmarkRarely"
// (the mark taken off) or "startOver" (have and rarelyNow); To buy is never touched. Returns {reset: {have,
// rarelyNow, unmarked}, usual}. {"action": "startOver", "week"} is the same as what "startOver".
// Staples (lib/staples.ts) are rows with a stapleId: PUT {"week", "stapleId", "have"} or {"stapleId", "checkEvery"},
// and POST {"action": "add", "stapleId"} puts one on the list. Keeping, editing and suggesting them: /api/staples.
// To put one on the list, POST /api/shopping with its name, qty, mealIds and ingredientId.
import { addAllAndLookUp, addStapleAndLookUp } from "../../../../lib/aisles.ts";
import { parseStapleTick, setStapleCheckEvery, setStapleHave } from "../../../../lib/staples.ts";
import { haveAllUnticked, RESETS, parseHave, resetWeek, type ResetWhat, setCheckEvery, setHave, undoAdded, undoHave, usualWeek } from "../../../../lib/usual-week.ts";
import { undoableRoute } from "../../../../lib/undo.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json(usualWeek());
}

export const PUT = undoableRoute(async (request: Request) => {
  const body = await request.json().catch(() => null);
  if (body && typeof body === "object" && "stapleId" in body) {
    const tick = parseStapleTick(body);
    if ("error" in tick) return Response.json(tick, { status: 400 });
    try {
      if ("checkEvery" in tick) {
        setStapleCheckEvery(tick.stapleId, tick.checkEvery);
      } else setStapleHave(tick.week, tick.stapleId, tick.have);
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 404 });
    }
    return Response.json(usualWeek());
  }
  const change = parseHave(body);
  if ("error" in change) return Response.json(change, { status: 400 });
  try {
    if ("checkEvery" in change) setCheckEvery(change.ingredientId, change.checkEvery);
    else setHave(change.week, change.ingredientId, change.have);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 404 });
  }
  return Response.json(usualWeek());
});

export const POST = undoableRoute(async (request: Request) => {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (body?.action === "addAll") {
    if (typeof body.week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.week)) return Response.json({ error: "week must be the week's Sunday, as YYYY-MM-DD." }, { status: 400 });
    try {
      const added = addAllAndLookUp(body.week).map((i) => i.id);
      return Response.json({ added, count: added.length, usual: usualWeek() });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 409 });
    }
  }
  if (body?.action === "add") {
    if (!Number.isInteger(body.stapleId) || (body.stapleId as number) < 1) return Response.json({ error: "stapleId must be a staple's id." }, { status: 400 });
    try {
      const item = addStapleAndLookUp(body.stapleId as number);
      return Response.json({ added: [item.id], count: 1, usual: usualWeek() });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 404 });
    }
  }
  if (body?.action === "undoAdd") {
    const ids = body.ids;
    if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id) && id > 0)) return Response.json({ error: "ids must be the added items' ids." }, { status: 400 });
    const removed = undoAdded(ids as number[]);
    return Response.json({ removed, usual: usualWeek() });
  }
  if (body?.action === "reset" || body?.action === "startOver") {
    if (typeof body.week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.week)) return Response.json({ error: "week must be the week's Sunday, as YYYY-MM-DD." }, { status: 400 });
    const what = body.action === "startOver" ? "startOver" : body.what;
    if (!RESETS.includes(what as ResetWhat)) return Response.json({ error: `what must be one of ${RESETS.join(", ")}.` }, { status: 400 });
    try {
      return Response.json({ reset: resetWeek(body.week, what as ResetWhat), usual: usualWeek() });
    } catch (e) {
      return Response.json({ error: (e as Error).message }, { status: 409 });
    }
  }
  if (body?.action === "haveAll" || body?.action === "undoHave") {
    if (typeof body.week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.week)) return Response.json({ error: "week must be the week's Sunday, as YYYY-MM-DD." }, { status: 400 });
    if (body.action === "haveAll") {
      try {
        return Response.json({ ticked: haveAllUnticked(body.week), usual: usualWeek() });
      } catch (e) {
        return Response.json({ error: (e as Error).message }, { status: 409 });
      }
    }
    const t = body.ticked as Record<string, unknown> | undefined;
    const ids = (v: unknown) => Array.isArray(v) && v.every((id) => Number.isInteger(id) && id > 0);
    if (!t || !ids(t.ingredientIds) || !ids(t.stapleIds)) return Response.json({ error: "ticked must be {ingredientIds, stapleIds}, as haveAll returned it." }, { status: 400 });
    const removed = undoHave(body.week, { ingredientIds: t.ingredientIds as number[], stapleIds: t.stapleIds as number[] });
    return Response.json({ removed, usual: usualWeek() });
  }
  return Response.json({ error: 'action must be "addAll", "add", "undoAdd", "haveAll", "undoHave" or "reset".' }, { status: 400 });
});
