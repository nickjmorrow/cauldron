import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

// Own database file, so the real one is never touched.
const FILE = "data/test-supplements.db";
process.env.CAULDRON_DB = FILE;
const { changeSupplement, contributions, dose, getSupplement, listSupplements, parseSupplement, removeSupplement, saveSupplement, supplementTotals } = await import(
  "./supplements.ts"
);

test.after(() => {
  for (const ext of ["", "-wal", "-shm"]) rmSync(FILE + ext, { force: true });
});

const parsed = (input: object) => {
  const out = parseSupplement(input);
  if ("error" in out) throw new Error(out.error);
  return out;
};

test("a supplement needs only a name; the rest has defaults", () => {
  assert.deepEqual(parsed({ name: "  Fish oil " }), {
    name: "Fish oil",
    product: "",
    amount: "",
    perDay: 1,
    time: "breakfast",
    withFood: false,
    note: "",
    status: "taking",
    reason: "",
    nutrients: {},
  });
});

test("what is wrong with a supplement is said plainly", () => {
  const error = (input: unknown) => (parseSupplement(input) as { error: string }).error;
  assert.match(error([]), /JSON object/);
  assert.match(error({ name: " " }), /needs a name/);
  assert.match(error({ name: "Zinc", time: "noon" }), /time must be one of breakfast, dinner, bedtime/);
  assert.match(error({ name: "Zinc", perDay: 0 }), /perDay must be a whole number from 1 to 12/);
  assert.match(error({ name: "Zinc", perDay: 1.5 }), /perDay must be a whole number/);
  assert.match(error({ name: "Zinc", withFood: "yes" }), /withFood must be true or false/);
  assert.match(error({ name: "Zinc", reason: 3 }), /reason must be text/);
  assert.match(error({ name: "Zinc", status: "paused" }), /status must be one of taking/);
  assert.match(error({ name: "Zinc", amount: 2 }), /amount must be text/);
  assert.match(error({ name: "Zinc", nutrients: { zink: 30 } }), /zink isn't a nutrient/);
  assert.match(error({ name: "Zinc", nutrients: { zinc: -1 } }), /Zinc must be a number, 0 or more/);
});

test("nutrients of 0 are left out", () => {
  assert.deepEqual(parsed({ name: "Zinc", nutrients: { zinc: 30, iron: 0 } }).nutrients, { zinc: 30 });
});

test("supplements are saved, listed in the order of the day, changed and removed", () => {
  const night = saveSupplement(parsed({ name: "Magnesium", time: "bedtime", amount: "2 capsules", nutrients: { magnesium: 200 } }));
  const morning = saveSupplement(parsed({ name: "Vitamin D", product: "1,000 IU softgel", amount: "1 softgel", nutrients: { vit_d: 1000 } }));
  saveSupplement(parsed({ name: "Fish oil", nutrients: { omega3: 1.2 } }));
  assert.deepEqual(
    listSupplements().map((s) => s.name),
    ["Fish oil", "Vitamin D", "Magnesium"],
  );
  assert.equal(getSupplement(morning.id)!.product, "1,000 IU softgel");

  const changed = saveSupplement({ ...night, amount: "1 capsule", nutrients: { magnesium: 100 } }, night.id);
  assert.equal(changed.id, night.id);
  assert.deepEqual(getSupplement(night.id)!.nutrients, { magnesium: 100 });

  assert.throws(() => saveSupplement(parsed({ name: "vitamin d" })), /already a supplement called/);
  assert.throws(() => saveSupplement(parsed({ name: "Fish oil" }), night.id), /already a supplement called/);

  removeSupplement(morning.id);
  assert.equal(getSupplement(morning.id), undefined);
});

test("only supplements being taken count toward the day", () => {
  const list = [
    { id: 1, ...parsed({ name: "A", nutrients: { zinc: 15, vit_d: 1000 } }) },
    { id: 2, ...parsed({ name: "B", nutrients: { zinc: 10 } }) },
    { id: 3, ...parsed({ name: "C", status: "sometimes", nutrients: { zinc: 50 } }) },
    { id: 4, ...parsed({ name: "D", status: "stopped", nutrients: { iron: 18 } }) },
    { id: 5, ...parsed({ name: "E", status: "suggested", nutrients: { magnesium: 200 } }) },
  ];
  assert.deepEqual(supplementTotals(list), { zinc: 25, vit_d: 1000 });
});

test("a nutrient is over when food and supplements together pass its upper limit", () => {
  const rows = contributions({ zinc: 20, vit_d: 500, calories: 2000 }, { zinc: 25, vit_d: 1000, b12: 500 }, { zinc: 40, vit_d: 4000 });
  assert.deepEqual(rows, [
    { key: "zinc", food: 20, supplements: 25, total: 45, ceiling: 40, over: true },
    { key: "vit_d", food: 500, supplements: 1000, total: 1500, ceiling: 4000, over: false },
    { key: "b12", food: 0, supplements: 500, total: 500, ceiling: undefined, over: false },
  ]);
});

test("the clock names the times used to have are still accepted", () => {
  assert.equal(parsed({ name: "A", time: "morning" }).time, "breakfast");
  assert.equal(parsed({ name: "A", time: "afternoon" }).time, "dinner");
  assert.equal(parsed({ name: "A", time: "evening" }).time, "dinner");
  assert.equal(parsed({ name: "A", time: "bedtime" }).time, "bedtime");
});

test("one field can be changed and the rest stay", () => {
  const saved = saveSupplement(parsed({ name: "Iron", amount: "1 tablet", perDay: 2, withFood: true, nutrients: { iron: 18 } }));
  const stopped = changeSupplement(saved.id, { status: "stopped", reason: "upset stomach" });
  assert.deepEqual(stopped, { ...saved, status: "stopped", reason: "upset stomach" });
  assert.deepEqual(getSupplement(saved.id), stopped);

  assert.deepEqual(changeSupplement(saved.id, { perDay: 0 }), { error: "perDay must be a whole number from 1 to 12." });
  assert.equal(getSupplement(saved.id)!.perDay, 2);
  assert.deepEqual(changeSupplement(saved.id, { name: "Fish oil" }), { error: 'There is already a supplement called "Fish oil".' });
  assert.deepEqual(changeSupplement(9999, { status: "taking" }), { error: "No supplement with that id." });
});

test("a dose reads as how much and how often", () => {
  assert.equal(dose({ amount: "1 capsule", perDay: 1 }), "1 capsule, once a day");
  assert.equal(dose({ amount: "2 softgels", perDay: 2 }), "2 softgels, twice a day");
  assert.equal(dose({ amount: "", perDay: 3 }), "3 times a day");
});

test("a table in its first shape is rebuilt, keeping its rows and renaming its clock times", async () => {
  const { getDb, migrateSupplements } = await import("./db.ts");
  const db = getDb();
  db.exec(`DROP TABLE supplements;
    CREATE TABLE supplements (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE COLLATE NOCASE,
      product TEXT NOT NULL DEFAULT '',
      amount TEXT NOT NULL DEFAULT '',
      time TEXT NOT NULL DEFAULT 'morning' CHECK (time IN ('morning','afternoon','evening','bedtime')),
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'taking' CHECK (status IN ('taking','sometimes','stopped')),
      nutrients TEXT NOT NULL DEFAULT '{}'
    );
    INSERT INTO supplements (id, name, amount, time, status, nutrients) VALUES
      (1, 'A', '1 capsule', 'morning', 'taking', '{"zinc":15}'), (2, 'B', '', 'afternoon', 'stopped', '{}'),
      (3, 'C', '', 'evening', 'sometimes', '{}'), (4, 'D', '', 'bedtime', 'taking', '{}');`);

  migrateSupplements(db);
  assert.deepEqual(
    listSupplements().map((s) => [s.id, s.name, s.time, s.status, s.perDay, s.withFood, s.reason]),
    [
      [1, "A", "breakfast", "taking", 1, false, ""],
      [2, "B", "dinner", "stopped", 1, false, ""],
      [3, "C", "dinner", "sometimes", 1, false, ""],
      [4, "D", "bedtime", "taking", 1, false, ""],
    ],
  );
  assert.deepEqual(getSupplement(1)!.nutrients, { zinc: 15 });
  assert.equal(saveSupplement(parsed({ name: "Idea", status: "suggested" })).status, "suggested");
  migrateSupplements(db); // already in the new shape: nothing to rebuild
  assert.equal(listSupplements().length, 5);
});
