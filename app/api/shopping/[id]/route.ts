import { parseChange, removeItem, updateItem } from "../../../../lib/shopping.ts";
import { undoableRoute } from "../../../../lib/undo.ts";

type Context = { params: Promise<{ id: string }> };
const notFound = () => Response.json({ error: "No item with that id." }, { status: 404 });

export const PATCH = undoableRoute(async (request: Request, { params }: Context) => {
  const change = parseChange(await request.json().catch(() => null), { needsName: false });
  if ("error" in change) return Response.json(change, { status: 400 });
  const item = updateItem(Number((await params).id), change);
  return item ? Response.json(item) : notFound();
});

export const DELETE = undoableRoute(async (_: Request, { params }: Context) => {
  return removeItem(Number((await params).id)) ? new Response(null, { status: 204 }) : notFound();
});
