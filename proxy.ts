// Runs before every request: refuses writes from other sites and API writes that aren't JSON (lib/write-guard.ts).
import { NextResponse, type NextRequest } from "next/server";
import { refuseWrite } from "./lib/write-guard.ts";

export function proxy(request: NextRequest) {
  const refused = refuseWrite(request.method, request.nextUrl.pathname, request.headers);
  return refused ? NextResponse.json({ error: refused.error }, { status: refused.status }) : NextResponse.next();
}

export const config = { matcher: "/((?!_next/static|_next/image|favicon.ico).*)" };
