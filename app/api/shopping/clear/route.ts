import { clearDone } from "../../../../lib/shopping.ts";
import { undoableRoute } from "../../../../lib/undo.ts";

// Hides every checked-off item, for the end of a trip.
export const POST = undoableRoute(async () => {
  clearDone();
  return new Response(null, { status: 204 });
});
