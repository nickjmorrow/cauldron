import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

// Own database file, so the real one is never touched. Made-up staples only.
const FILE = "data/test-staples.db";
process.env.CAULDRON_DB = FILE;
const { getDb } = await import("./db.ts");
const { getItem, updateItem } = await import("./shopping.ts");
const { addStaple, addStapleToList, listStaples, parseStaple, parseStapleTick, removeStaple, setStapleHave, settleSuggestions, updateStaple } = await import("./staples.ts");
const { addAllUnticked, setItemRarely, undoAdded, usualWeek } = await import("./usual-week.ts");

test.after(() => {
  for (const ext of ["", "-wal", "-shm"]) rmSync(FILE + ext, { force: true });
});

const now = new Date(2026, 11, 2);
const week = "2026-11-29";
const staples = (d = now) => usualWeek(d, new Map()).groups.flatMap((g) => g.items);
const ok = <T>(v: T | { error: string } | undefined): T => {
  if (!v || (typeof v === "object" && "error" in (v as object))) throw new Error(JSON.stringify(v));
  return v as T;
};

test("kept staples show in the usual week in their own groups, in the groups' order", () => {
  ok(addStaple({ name: "Sparkling water", group: "For hosting", buy: "1 case" }));
  ok(addStaple({ name: "Rice vinegar", group: "Pantry", buy: "1 bottle" }));
  ok(addStaple({ name: "Smoked paprika", group: "Spices & seasonings" }));
  const usual = usualWeek(now, new Map());
  assert.deepEqual(
    usual.groups.map((g) => [g.title, g.holds]),
    [
      ["Pantry", "Staples"],
      ["Spices & seasonings", "Staples"],
      ["For hosting", "Staples"],
    ],
  );
  const water = staples().find((i) => i.name === "Sparkling water")!;
  assert.equal(water.amount, "1 case");
  assert.equal(water.ingredientId, 0);
  assert.ok(water.stapleId);
  assert.equal(usual.toAdd, 3);
  assert.ok("error" in addStaple({ name: "rice VINEGAR" }), "names are unique, case aside");
});

test("suggestions wait for a yes: never counted or added until accepted, and a no isn't suggested again", () => {
  const idea = ok(addStaple({ name: "Cranberry juice", group: "For hosting", buy: "1 carton", status: "suggested", reason: "for guests" }));
  ok(addStaple({ name: "Capers", group: "Pantry", status: "suggested", reason: "quick sauces" }));
  assert.deepEqual(
    usualWeek(now, new Map()).suggested!.map((s) => s.name),
    ["Capers", "Cranberry juice"],
  );
  assert.equal(
    staples().find((i) => i.name === "Cranberry juice"),
    undefined,
  );
  assert.throws(() => addStapleToList(idea.id), /No kept staple/);
  ok(updateStaple(idea.id, { status: "kept" }));
  assert.ok(staples().find((i) => i.name === "Cranberry juice"));
  assert.equal(settleSuggestions("dropped"), 1);
  assert.equal(usualWeek(now, new Map()).suggested!.length, 0);
  assert.equal(
    listStaples().find((s) => s.name === "Capers"),
    undefined,
    "dropped ones are stored, not listed",
  );
  assert.ok("error" in addStaple({ name: "Capers", status: "suggested" }), "a dropped idea isn't suggested again");
  const kept = ok(addStaple({ name: "Capers", group: "Pantry" }));
  assert.equal(kept.status, "kept", "but he can still add it himself");
});

test("ticks, add, add all, undo and 'rarely runs out' work for staples as for ingredients", () => {
  const paprika = staples().find((i) => i.name === "Smoked paprika")!;
  setStapleHave(week, paprika.stapleId!, true);
  assert.equal(staples().find((i) => i.name === "Smoked paprika")!.have, true);
  const water = staples().find((i) => i.name === "Sparkling water")!;
  const item = addStapleToList(water.stapleId!, { now });
  assert.equal(item.qty, "1 case");
  assert.deepEqual(item.meals, ["Staple"]);
  assert.equal(staples().find((i) => i.name === "Sparkling water")!.onList, true);
  const before = usualWeek(now, new Map()).toAdd!;
  const added = addAllUnticked(week, { now });
  assert.equal(added.length, before);
  assert.equal(usualWeek(now, new Map()).toAdd, 0);
  assert.equal(undoAdded(added.map((i) => i.id)), added.length);
  // Checked every 4 weeks: paprika was ticked this week, so it waits next week.
  ok(updateStaple(paprika.stapleId!, { checkEvery: 4 }));
  const next = new Date(2026, 11, 9);
  assert.equal(
    staples(next).find((i) => i.name === "Smoked paprika"),
    undefined,
  );
  assert.deepEqual(
    usualWeek(next, new Map()).rarely!.map((i) => [i.name, i.nextCheck]),
    [["Smoked paprika", "2026-12-27"]],
  );
  // Marked from its list item: the staple it was added for waits in the fold once the item is bought.
  setItemRarely(item.id, true, now);
  assert.equal(getItem(item.id)!.rarely, true);
  // Bought sparkling water (checked off) on its own list item; removing the staple takes its ticks and adds with it.
  updateItem(item.id, { done: true });
  assert.ok(getItem(item.id));
  assert.ok(usualWeek(now, new Map()).rarely!.some((i) => i.name === "Sparkling water"));
  assert.ok(removeStaple(water.stapleId!));
  assert.equal(getDb().prepare("SELECT COUNT(*) AS n FROM staple_added WHERE staple_id = ?").get(water.stapleId!)!.n, 0);
});

test("staple input is checked", () => {
  assert.ok("error" in parseStaple({}, { needsName: true }));
  assert.ok("error" in parseStaple({ name: "x", group: " " }));
  assert.ok("error" in parseStaple({ name: "x", checkEvery: 0 }));
  assert.ok("error" in parseStaple({ name: "x", status: "maybe" }));
  assert.deepEqual(parseStaple({ name: " Honey ", buy: "1 jar" }), { name: "Honey", buy: "1 jar" });
  assert.ok("error" in parseStapleTick({ stapleId: 1, week: "soon", have: true }));
  assert.deepEqual(parseStapleTick({ stapleId: 1, checkEvery: 4 }), { stapleId: 1, checkEvery: 4 });
  assert.throws(() => setStapleHave(week, 99999, true), /No staple/);
});
