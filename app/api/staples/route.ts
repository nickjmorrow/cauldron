// Staples (lib/staples.ts): things kept in the house that no usual meal accounts for, checked in the usual week.
// No authentication: see the README on running behind a VPN.
// GET: {staples: [...]}, kept and suggested (not dropped). POST {name, group?, buy?, checkEvery?, status?, reason?}
// adds one (kept unless status says "suggested"); POST {"action": "acceptAll"} or {"action": "dropAll"} settles every
// suggestion. Change or remove one at /api/staples/<id>; tick one at /api/shopping/usual.
import { addStaple, listStaples, parseStaple, settleSuggestions } from "../../../lib/staples.ts";
import { undoableRoute } from "../../../lib/undo.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ staples: listStaples() });
}

export const POST = undoableRoute(async (request: Request) => {
  const body = await request.json().catch(() => null);
  if (body?.action === "acceptAll" || body?.action === "dropAll") {
    const changed = settleSuggestions(body.action === "acceptAll" ? "kept" : "dropped");
    return Response.json({ changed, staples: listStaples() });
  }
  const change = parseStaple(body, { needsName: true });
  if ("error" in change) return Response.json(change, { status: 400 });
  const staple = addStaple({ ...change, name: change.name! });
  if ("error" in staple) return Response.json(staple, { status: 409 });
  return Response.json(staple, { status: 201 });
});
