import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Own database file, so the real one is never touched. Made-up items only.
const FILE = "data/test-undo.db";
process.env.CAULDRON_DB = FILE;
const { getDb, PHOTOS_DIR } = await import("./db.ts");
const { addItem, getItem, removeItem, updateItem, clearDone } = await import("./shopping.ts");
const { addStaple, removeStaple, setStapleHave, updateStaple } = await import("./staples.ts");
const { setCheckEvery, setHave } = await import("./usual-week.ts");
const { changeSupplement, getSupplement, parseSupplement, saveSupplement } = await import("./supplements.ts");
const { latest, outsideUndo, undo, undoable } = await import("./undo.ts");

test.after(() => {
  for (const ext of ["", "-wal", "-shm"]) rmSync(FILE + ext, { force: true });
  rmSync(PHOTOS_DIR, { recursive: true, force: true });
});

const db = getDb();
const ok = (r: ReturnType<typeof undo>) => {
  assert.ok(!("error" in r), "error" in r ? r.error : "");
  return r as { label: string };
};
const refused = (r: ReturnType<typeof undo>, pattern: RegExp) => {
  assert.ok("error" in r, "should refuse");
  assert.match((r as { error: string }).error, pattern);
  assert.equal((r as { status: number }).status, 409);
};
async function did<T>(fn: () => T, client = "web-a") {
  const { value, undo: entry } = await undoable({ client }, fn);
  assert.ok(entry, "the change was recorded");
  return { value, key: entry!.key, label: entry!.label };
}

test("checking an item off is undone and redone, and refused once it was changed elsewhere", async () => {
  const item = addItem({ name: "Sparkling water" });
  const off = await did(() => updateItem(item.id, { done: true }));
  assert.equal(off.label, "Check off Sparkling water");
  ok(undo(off.key));
  assert.equal(getItem(item.id)!.done, false);
  refused(undo(off.key), /already undone/);
  ok(undo(off.key, true));
  assert.equal(getItem(item.id)!.done, true);

  // Unchecked on another device since: undoing the check-off would overwrite that, so it refuses and changes nothing.
  updateItem(item.id, { done: false });
  updateItem(item.id, { qty: "2" });
  refused(undo(off.key), /changed since/);
  assert.equal(getItem(item.id)!.qty, "2");
});

test("undoing an add removes the item even after its aisle lookup filled in; undoing a remove brings back the same item and photo", async () => {
  const added = await did(() => addItem({ name: "Rice crackers", mealIds: [] }));
  assert.equal(added.label, "Add Rice crackers");
  // A lookup that finishes later isn't part of the change, and doesn't count as a change since.
  outsideUndo(() => db.prepare("UPDATE shopping_items SET aisle = '7', aisle_from = 'store', lookup = 0 WHERE id = ?").run(added.value.id));
  ok(undo(added.key));
  assert.equal(getItem(added.value.id), undefined);
  ok(undo(added.key, true));
  assert.equal(getItem(added.value.id)!.name, "Rice crackers");

  const kept = addItem({ name: "Paper towels", qty: "1 pack", note: "the big ones", meals: ["Hosting"] });
  mkdirSync(PHOTOS_DIR, { recursive: true });
  db.prepare("UPDATE shopping_items SET photo_type = 'image/jpeg', photo_at = 'x' WHERE id = ?").run(kept.id);
  writeFileSync(join(PHOTOS_DIR, String(kept.id)), "jpeg");
  const removed = await did(() => removeItem(kept.id));
  assert.equal(removed.label, "Remove Paper towels");
  assert.ok(!existsSync(join(PHOTOS_DIR, String(kept.id))));
  ok(undo(removed.key));
  const back = getItem(kept.id)!;
  assert.deepEqual([back.id, back.qty, back.note, back.meals], [kept.id, "1 pack", "the big ones", ["Hosting"]]);
  assert.ok(existsSync(join(PHOTOS_DIR, String(kept.id))), "the photo came back");
});

test("clearing checked-off items is one step", async () => {
  const a = addItem({ name: "Lemons" });
  const b = addItem({ name: "Limes" });
  updateItem(a.id, { done: true });
  updateItem(b.id, { done: true });
  const cleared = await did(() => clearDone());
  assert.equal(cleared.label, "Clear checked-off items");
  ok(undo(cleared.key));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM shopping_items WHERE cleared = 1 AND id IN (?, ?)").get(a.id, b.id)!.n, 0);
});

test("weekly check: at-home ticks, rarely runs out and staples undo", async () => {
  const ing = Number(db.prepare("INSERT INTO ingredients (name, serving, status) VALUES ('Frozen peas', '100 g', 'approved')").run().lastInsertRowid);
  const have = await did(() => setHave("2026-11-29", ing, true));
  assert.equal(have.label, "Have Frozen peas");
  ok(undo(have.key));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM usual_have WHERE ingredient_id = ?").get(ing)!.n, 0);

  const rarely = await did(() => setCheckEvery(ing, 4));
  assert.equal(rarely.label, "Rarely runs out: Frozen peas");
  ok(undo(rarely.key));
  assert.equal(db.prepare("SELECT check_every_weeks AS w FROM ingredients WHERE id = ?").get(ing)!.w, 1);

  const staple = addStaple({ name: "Sea salt", group: "Pantry" }) as { id: number };
  const kept = await did(() => updateStaple(staple.id, { status: "dropped" }));
  assert.equal(kept.label, "Drop Sea salt");
  ok(undo(kept.key));
  const tick = await did(() => setStapleHave("2026-11-29", staple.id, true));
  assert.equal(tick.label, "Have Sea salt");
  const gone = await did(() => removeStaple(staple.id));
  ok(undo(gone.key));
  assert.equal(db.prepare("SELECT status FROM staples WHERE id = ?").get(staple.id)!.status, "kept");
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM staple_have WHERE staple_id = ?").get(staple.id)!.n, 1, "its tick, removed with it, came back too");
});

test("undoing a frozen batch refuses while thaw steps have drawn from it", async () => {
  const stew = Number(db.prepare("INSERT INTO components (name, kind, method, freezes) VALUES ('Lentil stew', 'other', 'cook', 1)").run().lastInsertRowid);
  const made = await did(() => {
    db.prepare("INSERT INTO prep_done (week, key) VALUES ('2026-11-29', 'make-stew')").run();
    db.prepare("INSERT INTO freezer_batches (component_id, made_on, servings, week, key) VALUES (?, '2026-11-29', 4, '2026-11-29', 'make-stew')").run(stew);
  });
  const batch = db.prepare("SELECT id FROM freezer_batches WHERE component_id = ?").get(stew)!.id as number;
  const thaw = await did(() => db.prepare("INSERT INTO freezer_draws (week, key, batch_id, servings) VALUES ('2026-11-29', 'thaw-stew', ?, 2)").run(batch));
  refused(undo(made.key), /depend/);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM freezer_draws").get()!.n, 1, "nothing changed");
  ok(undo(thaw.key));
  ok(undo(made.key));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM freezer_batches").get()!.n, 0);
});

test("a supplement change undoes", async () => {
  const s = saveSupplement(parseSupplement({ name: "Test capsule", amount: "1 capsule" }) as never);
  const changed = await did(() => changeSupplement(s.id, { perDay: 2 }));
  assert.equal(changed.label, "Change Test capsule");
  ok(undo(changed.key));
  assert.equal(getSupplement(s.id)!.perDay, 1);
});

test("changes running at the same time are kept apart, and each browser has its own undo and redo", async () => {
  const a = addItem({ name: "Oat milk" });
  const b = addItem({ name: "Almond milk" });
  const [one, two] = await Promise.all([
    undoable({ client: "web-1" }, async () => {
      await new Promise((r) => setTimeout(r, 5));
      updateItem(a.id, { qty: "2" });
    }),
    undoable({ client: "web-2" }, async () => {
      updateItem(b.id, { qty: "3" });
      await new Promise((r) => setTimeout(r, 10));
    }),
  ]);
  assert.equal(one.undo!.label, "Change Oat milk");
  assert.equal(two.undo!.label, "Change Almond milk");
  assert.equal(latest("web-1"), one.undo!.key);
  ok(undo(latest("web-1")!));
  assert.equal(getItem(b.id)!.qty, "3", "the other browser's change stays");
  assert.equal(latest("web-1", true), one.undo!.key);
  // A new change ends the redo.
  await undoable({ client: "web-1" }, () => updateItem(a.id, { note: "barista" }));
  assert.equal(latest("web-1", true), null);
  // A change that writes nothing isn't recorded.
  assert.equal((await undoable({ client: "web-1" }, () => getItem(a.id))).undo, null);
  const missing = undo("no-such-key");
  assert.equal("status" in missing && missing.status, 404);
});
