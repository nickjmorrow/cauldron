// "Rarely runs out" from the shopping list: PUT {"rarely": true} marks what the item was added for (its ingredient,
// or the kept staple it was added for) as checked only every few weeks in the usual week; false sets it back to every
// week. Returns the item again. 404 for no such item; 400 for an item typed in by hand, which traces to neither.
// No authentication: see the README on running behind a VPN.
import { getItem } from "../../../../../lib/shopping.ts";
import { setItemRarely } from "../../../../../lib/usual-week.ts";
import { undoableRoute } from "../../../../../lib/undo.ts";

type Context = { params: Promise<{ id: string }> };

export const PUT = undoableRoute(async (request: Request, { params }: Context) => {
  const id = Number((await params).id);
  const body = (await request.json().catch(() => null)) as { rarely?: unknown } | null;
  if (typeof body?.rarely !== "boolean") return Response.json({ error: "rarely must be true or false." }, { status: 400 });
  if (!getItem(id)) return Response.json({ error: "No item with that id." }, { status: 404 });
  try {
    setItemRarely(id, body.rarely);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
  return Response.json(getItem(id));
});
