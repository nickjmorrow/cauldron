// Kitchen tools (lib/equipment.ts). No authentication: see the README on running behind a VPN. GET lists them; POST
// adds one ({name, product, owned, note}) and returns it.
import { listTools, parseTool, saveTool } from "../../../lib/equipment.ts";
import { undoableRoute } from "../../../lib/undo.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ tools: listTools() });
}

export const POST = undoableRoute(async (request: Request) => {
  const input = parseTool(await request.json().catch(() => null));
  if ("error" in input) return Response.json(input, { status: 400 });
  try {
    const id = saveTool(input);
    return Response.json(
      listTools().find((t) => t.id === id),
      { status: 201 },
    );
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
});
