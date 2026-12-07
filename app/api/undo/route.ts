// Undo and redo (lib/undo.ts). No authentication: see the README on running behind a VPN.
// POST {"key": "…"} takes that change back; {"key", "redo": true} makes it again. Without a key it takes the newest
// change of the client named in the Cauldron-Client header. Answers {label} (what was undone), 404 when the key isn't
// in the history, or 409 with {error} when it can't be undone because things changed since.
import { latest, undo } from "../../../lib/undo.ts";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { key?: unknown; redo?: unknown } | null;
  const redo = body?.redo === true;
  const key = typeof body?.key === "string" && body.key ? body.key : latest(request.headers.get("cauldron-client") ?? "", redo);
  if (!key) return Response.json({ error: redo ? "Nothing to redo." : "Nothing to undo." }, { status: 404 });
  const result = undo(key, redo);
  return "error" in result ? Response.json({ error: result.error }, { status: result.status }) : Response.json({ key, label: result.label });
}
