// The week's prep as a checklist, for other clients (the phone and Mac apps, an assistant). No authentication: see
// the README on running behind a VPN. GET returns the standing list (each thing once, for half a week) and the next two
// prep days' tasks, with what's ticked; PUT ticks one row ({"week": "YYYY-MM-DD", "keys": ["..."], "done": true}, or
// "key" for one task) and returns it all again. Ticking a make step that
// freezes servings records the batch; ticking a thaw takes servings out. 409 when the tick can't be undone or done.
// ?skip=Lunch&skip=Snack (GET and PUT) leaves those meals out of what's returned; a tick is the whole step's either way.
import { parsePrepDone, prepWeek, setPrepDone } from "../../../../lib/prep-week.ts";
import { undoableRoute } from "../../../../lib/undo.ts";

export const dynamic = "force-dynamic";

const week = (request: Request) => prepWeek(new Date(), undefined, new URL(request.url).searchParams.getAll("skip"));

export async function GET(request: Request) {
  return Response.json(week(request));
}

export const PUT = undoableRoute(async (request: Request) => {
  const tick = parsePrepDone(await request.json().catch(() => null));
  if ("error" in tick) return Response.json(tick, { status: 400 });
  try {
    setPrepDone(tick.week, tick.keys, tick.done);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 409 });
  }
  return Response.json(week(request));
});
