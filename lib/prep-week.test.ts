import test from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";

// Own database file, so the real one is never touched.
const FILE = "data/test-prep-week.db";
process.env.CAULDRON_DB = FILE;
const { getDb } = await import("./db.ts");
const { dayString, parsePrepDone, planWeek, prepWeek, setPrepDone, sundayOf } = await import("./prep-week.ts");
type Prep = import("./prep.ts").Prep;

test.after(() => {
  for (const ext of ["", "-wal", "-shm"]) rmSync(FILE + ext, { force: true });
});

const prep = (mealId: number, name: string, task: string, makes: number, keepsDays: number, everyDays: number, perWeek: number): Prep => ({
  mealId,
  name,
  task,
  makes,
  keepsDays,
  everyDays,
  perWeek,
  lastsDays: null,
  suggestedDays: null,
  runsOut: false,
  outlastsKeeping: false,
});
const chicken = prep(1, "Roast Chicken", "Roast a tray", 3, 4, 4, 4);
const rice = prep(2, "Rice", "Cook a pot", 3, 4, 7, 3);
const stew = prep(7, "Stew", "Make a pot and freeze half", 4, 4, 7, 3);
const dressing = prep(3, "Dressing", "Shake up a jar", 8, 30, 7, 2);
const sauce = prep(4, "Sauce", "Cook a batch and freeze it in portions", 8, 4, 14, 2);
const bread = prep(5, "Bread", "Bake a loaf", 8, 14, 14, 3);
const unused = prep(6, "Cake", "Bake one", 8, 4, 7, 0);
const all = [chicken, rice, stew, dressing, sauce, bread, unused];

const tasks = (days: ReturnType<typeof planWeek>, label: string) => days.find((d) => d.label === label)!.tasks.map((t) => `${t.kind} ${t.name}`);
const sunday = new Date(2026, 10, 29);
const next = new Date(2026, 11, 6);

test("the week's Sunday is found from any day, in local time", () => {
  assert.equal(dayString(sundayOf(new Date(2026, 11, 5, 23, 30))), "2026-11-29");
  assert.equal(dayString(sundayOf(new Date(2026, 11, 6, 0, 5))), "2026-12-06");
});

test("prep lands on Sunday and Wednesday so every meal has what it needs", () => {
  const days = planWeek(all, sunday);
  assert.deepEqual(
    days.map((d) => [d.label, d.date, d.covers]),
    [
      ["Sunday", "2026-11-29", "Sun–Tue"],
      ["Wednesday", "2026-12-02", "Wed–Sat"],
    ],
  );
  const both = [...tasks(days, "Sunday"), ...tasks(days, "Wednesday")];
  // A batch that keeps only days is made on both prep days; one not in the day is left out.
  assert.equal(both.filter((t) => t === "make Roast Chicken").length, 2);
  assert.ok(!both.some((t) => t.includes("Cake")));
  // So is a weekly batch that keeps 4 days, about as much as each half week eats.
  assert.equal(both.filter((t) => t === "make Rice").length, 2);
  assert.equal(days[0].tasks.find((t) => t.name === "Rice")!.note, "about 1 serving");
  assert.equal(days[1].tasks.find((t) => t.name === "Rice")!.note, "about 2 servings");
  // A weekly batch frozen in portions: made Sunday, out of the freezer on Wednesday.
  assert.ok(tasks(days, "Sunday").includes("make Stew"));
  assert.ok(tasks(days, "Wednesday").includes("thaw Stew"));
  // One that keeps the week needs no freezer.
  assert.ok(!both.includes("thaw Dressing"));
  // Out of the freezer comes first on a prep day.
  assert.equal(tasks(days, "Wednesday")[0].startsWith("thaw"), true);
});

test("a batch made every 2 weeks lands on alternate Sundays; frozen portions come out in between", () => {
  const made = (d: Date) => [...tasks(planWeek(all, d), "Sunday")].filter((t) => t.startsWith("make") && (t.includes("Sauce") || t.includes("Bread")));
  // Spread over the two weeks rather than both in one.
  assert.equal(made(sunday).length, 1);
  assert.equal(made(next).length, 1);
  assert.notDeepEqual(made(sunday), made(next));
  for (const d of [sunday, next]) {
    const days = planWeek(all, d);
    const sauceMade = tasks(days, "Sunday").includes("make Sauce");
    assert.equal(tasks(days, "Sunday").includes("thaw Sauce"), !sauceMade);
    assert.ok(tasks(days, "Wednesday").includes("thaw Sauce"));
    // Bread isn't frozen by its task, so nothing is moved for it.
    assert.ok(!tasks(days, "Wednesday").includes("thaw Bread"));
  }
  const thaw = planWeek(all, sunday)[1].tasks.find((t) => t.name === "Sauce")!;
  assert.equal(thaw.text, "Move from the freezer to the fridge");
  assert.equal(thaw.note, "1 serving");
});

test("ticks are kept per week, so a new week starts with nothing ticked", () => {
  const db = getDb();
  const m = Number(db.prepare("INSERT INTO meals (name, status) VALUES ('Roast Chicken', 'approved')").run().lastInsertRowid);
  const day = Number(db.prepare("INSERT INTO days (name, position) VALUES ('Standard day', 1)").run().lastInsertRowid);
  const slot = Number(db.prepare("INSERT INTO day_slots (day_id, name, position) VALUES (?, 'Dinner', 1)").run(day).lastInsertRowid);
  db.prepare("INSERT INTO slot_options (slot_id, meal_id, part) VALUES (?, ?, 0)").run(slot, m);
  db.prepare("INSERT INTO meal_prep (meal_id, task, makes, keeps_days, every_days) VALUES (?, 'Roast a tray', 3, 4, 4)").run(m);

  const now = new Date();
  const week = prepWeek(now);
  assert.equal(week.week, week.days[0].week);
  const key = week.days[0].tasks[0].key;
  setPrepDone(week.week, key, true);
  assert.equal(prepWeek(now).days[0].tasks[0].done, true);
  const later = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  assert.equal(prepWeek(later).days[0].tasks[0].done, false);
  setPrepDone(week.week, key, false);
  assert.equal(prepWeek(now).days[0].tasks[0].done, false);
});

test("the next two prep days are shown, crossing into next week after Wednesday", () => {
  const show = (d: Date) => prepWeek(d).days.map((x) => [x.label, x.date, x.week, x.when]);
  // Sunday itself: today's prep, then Wednesday.
  assert.deepEqual(show(new Date(2026, 10, 29, 9)), [
    ["Sunday", "2026-11-29", "2026-11-29", "Today"],
    ["Wednesday", "2026-12-02", "2026-11-29", ""],
  ]);
  // Tuesday: Wednesday is tomorrow; next is the coming Sunday, saved under its own week.
  assert.deepEqual(show(new Date(2026, 11, 1, 20)), [
    ["Wednesday", "2026-12-02", "2026-11-29", "Tomorrow"],
    ["Sunday", "2026-12-06", "2026-12-06", ""],
  ]);
  // Saturday: both prep days are in the week ahead.
  assert.deepEqual(show(new Date(2026, 11, 5, 12)), [
    ["Sunday", "2026-12-06", "2026-12-06", "Tomorrow"],
    ["Wednesday", "2026-12-09", "2026-12-06", ""],
  ]);
  // A tick on next week's Sunday, made this Saturday, is kept under that week. (Dates near today, because a tick
  // clears out weeks before last week.)
  const sunday = sundayOf(new Date());
  const sat = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + 6, 12);
  const nextSunday = new Date(sunday.getFullYear(), sunday.getMonth(), sunday.getDate() + 7, 8);
  const ahead = prepWeek(sat);
  assert.equal(ahead.days[0].week, dayString(nextSunday));
  setPrepDone(ahead.days[0].week, ahead.days[0].tasks[0].key, true);
  assert.equal(prepWeek(sat).days[0].tasks[0].done, true);
  assert.equal(prepWeek(nextSunday).days[0].tasks[0].done, true);
});

test("a tick from outside is checked", () => {
  assert.deepEqual(parsePrepDone({ week: "2026-11-29", key: "make:1:Sunday", done: true }), { week: "2026-11-29", key: "make:1:Sunday", done: true });
  assert.ok("error" in parsePrepDone({ week: "Sunday", key: "x", done: true }));
  assert.ok("error" in parsePrepDone({ week: "2026-11-29", key: "", done: true }));
  assert.ok("error" in parsePrepDone({ week: "2026-11-29", key: "x", done: "yes" }));
});
