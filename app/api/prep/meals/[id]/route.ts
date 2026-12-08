// How a meal is made on the day, for the prep guide (lib/prep-guide.ts). PUT {freshMinutes, freshNote, toolIds}: each
// left out keeps what's stored; freshMinutes null says nothing about it. Returns the guide.
import { parseMealPrep, prepGuide, setMealPrep } from "../../../../../lib/prep-guide.ts";
import { undoableRoute } from "../../../../../lib/undo.ts";

type Context = { params: Promise<{ id: string }> };

export const PUT = undoableRoute(async (request: Request, { params }: Context) => {
  const input = parseMealPrep(await request.json().catch(() => null));
  if ("error" in input) return Response.json(input, { status: 400 });
  try {
    setMealPrep(Number((await params).id), input);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 404 });
  }
  return Response.json(prepGuide());
});
