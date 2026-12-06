// JSON API for what's made ahead, for other clients (the phone and Mac apps, an assistant). No authentication: see
// the README on running behind a VPN. GET returns every component (lib/components.ts) with how much the usual week
// eats; change them through /api/components.
import { listComponents } from "../../../lib/components.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ components: listComponents() });
}
