// One staple (lib/staples.ts). PATCH with any of {name, group, buy, checkEvery, status, reason} (status "kept" accepts a
// suggestion, "dropped" says no to it); DELETE removes it. No authentication: see the README on running behind a VPN.
import { parseStaple, removeStaple, updateStaple } from "../../../../lib/staples.ts";
import { undoableRoute } from "../../../../lib/undo.ts";

const idOf = async (params: Promise<{ id: string }>) => {
  const id = Number((await params).id);
  return Number.isInteger(id) && id > 0 ? id : null;
};

export const PATCH = undoableRoute(async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const id = await idOf(params);
  if (id === null) return Response.json({ error: "No staple with that id." }, { status: 404 });
  const change = parseStaple(await request.json().catch(() => null));
  if ("error" in change) return Response.json(change, { status: 400 });
  const staple = updateStaple(id, change);
  if (!staple) return Response.json({ error: "No staple with that id." }, { status: 404 });
  if ("error" in staple) return Response.json(staple, { status: 409 });
  return Response.json(staple);
});

export const DELETE = undoableRoute(async (_request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const id = await idOf(params);
  if (id === null || !removeStaple(id)) return Response.json({ error: "No staple with that id." }, { status: 404 });
  return new Response(null, { status: 204 });
});
