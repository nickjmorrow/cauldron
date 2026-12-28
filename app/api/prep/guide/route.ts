// The prep guide (lib/prep-guide.ts), for other clients (the phone and Mac apps, an assistant). No authentication: see
// the README on running behind a VPN. GET returns every option of the day by slot, with what's made ahead for it and
// how much goes in, or how long it takes made on the day; each thing made ahead with its batch, keeping, prep day,
// steps and tools; the kitchen tools; and the meals with neither (`missing`).
// ?skip=Lunch leaves that meal out, with what only it eats.
import { prepGuide } from "../../../../lib/prep-guide.ts";

export const dynamic = "force-dynamic";

export async function GET(request?: Request) {
  return Response.json(prepGuide(undefined, request ? new URL(request.url).searchParams.getAll("skip") : []));
}
