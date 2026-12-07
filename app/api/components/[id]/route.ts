// One component, by id: PUT replaces it (the same fields as POST /api/components), DELETE removes it.
import { listComponents, parseComponent, removeComponent, saveComponent } from "../../../../lib/components.ts";
import { undoableRoute } from "../../../../lib/undo.ts";

type Context = { params: Promise<{ id: string }> };

export const PUT = undoableRoute(async (request: Request, { params }: Context) => {
  const id = Number((await params).id);
  const input = parseComponent(await request.json().catch(() => null));
  if ("error" in input) return Response.json(input, { status: 400 });
  try {
    saveComponent(input, id);
  } catch (e) {
    const message = (e as Error).message;
    return Response.json({ error: message }, { status: message.startsWith("No component") ? 404 : 400 });
  }
  return Response.json(listComponents().find((c) => c.id === id));
});

export const DELETE = undoableRoute(async (_: Request, { params }: Context) => {
  return removeComponent(Number((await params).id)) ? new Response(null, { status: 204 }) : Response.json({ error: "No component with that id." }, { status: 404 });
});
