// One kitchen tool, by id: PUT replaces it (the same fields as POST /api/equipment), DELETE removes it.
import { listTools, parseTool, removeTool, saveTool } from "../../../../lib/equipment.ts";
import { undoableRoute } from "../../../../lib/undo.ts";

type Context = { params: Promise<{ id: string }> };

export const PUT = undoableRoute(async (request: Request, { params }: Context) => {
  const id = Number((await params).id);
  const input = parseTool(await request.json().catch(() => null));
  if ("error" in input) return Response.json(input, { status: 400 });
  try {
    saveTool(input, id);
  } catch (e) {
    const message = (e as Error).message;
    return Response.json({ error: message }, { status: message.startsWith("No tool") ? 404 : 400 });
  }
  return Response.json(listTools().find((t) => t.id === id));
});

export const DELETE = undoableRoute(async (_: Request, { params }: Context) => {
  return removeTool(Number((await params).id)) ? new Response(null, { status: 204 }) : Response.json({ error: "No tool with that id." }, { status: 404 });
});
