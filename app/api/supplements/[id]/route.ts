// One supplement: GET returns it, PUT replaces it (the same shape as POST /api/supplements), PATCH changes only the
// fields sent ({"perDay": 2}), DELETE removes it.
import { changeSupplement, getSupplement, parseSupplement, removeSupplement, saveSupplement } from "../../../../lib/supplements.ts";
import { undoableRoute } from "../../../../lib/undo.ts";

type Context = { params: Promise<{ id: string }> };
const notFound = () => Response.json({ error: "No supplement with that id." }, { status: 404 });

export async function GET(_: Request, { params }: Context) {
  const supplement = getSupplement(Number((await params).id));
  return supplement ? Response.json(supplement) : notFound();
}

export const PUT = undoableRoute(async (request: Request, { params }: Context) => {
  const id = Number((await params).id);
  if (!getSupplement(id)) return notFound();
  const supplement = parseSupplement(await request.json().catch(() => null));
  if ("error" in supplement) return Response.json(supplement, { status: 400 });
  try {
    return Response.json(saveSupplement(supplement, id));
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 409 });
  }
});

export const PATCH = undoableRoute(async (request: Request, { params }: Context) => {
  const id = Number((await params).id);
  if (!getSupplement(id)) return notFound();
  const change = await request.json().catch(() => null);
  if (typeof change !== "object" || change === null || Array.isArray(change)) return Response.json({ error: "Send a JSON object." }, { status: 400 });
  const result = changeSupplement(id, change);
  return "error" in result ? Response.json(result, { status: 400 }) : Response.json(result);
});

export const DELETE = undoableRoute(async (_: Request, { params }: Context) => {
  const id = Number((await params).id);
  if (!getSupplement(id)) return notFound();
  removeSupplement(id);
  return new Response(null, { status: 204 });
});
