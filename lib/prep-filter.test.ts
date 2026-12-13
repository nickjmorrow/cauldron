import test from "node:test";
import assert from "node:assert/strict";
import { activeFilter, dayTitle, NOT_SCHEDULED, prepSections, suggestedFilter } from "./prep-filter.ts";
import type { PrepDay, PrepTask, PrepWeek } from "./prep-week.ts";

const task = (key: string) => ({ key, name: key }) as PrepTask;
const day = (date: string, label: string, when: string, keys: string[]): PrepDay => ({ week: "2027-01-03", date, label, when, covers: "", tasks: keys.map(task), groups: [] });
// A Sunday: today is a prep day, Wednesday is the other; jam isn't due on either.
const week: PrepWeek = {
  week: "2027-01-03",
  today: "2027-01-03",
  days: [day("2027-01-03", "Sunday", "Today", ["rice", "chicken"]), day("2027-01-06", "Wednesday", "", ["rice"])],
  unscheduled: [task("jam")],
};
const keys = (filter: string | null) => prepSections(week, filter).map((s) => [s.title, s.day?.date ?? null, s.tasks.map((t) => t.key)]);

test("the tab opens on the next prep day, the filter the current day suggests", () => {
  assert.equal(suggestedFilter(week), "2027-01-03");
  assert.equal(activeFilter(week, null), "2027-01-03");
  assert.deepEqual(keys(activeFilter(week, null)), [["Sunday · Today", "2027-01-03", ["rice", "chicken"]]]);
  assert.equal(suggestedFilter({ ...week, days: [] }), null, "no prep days: nothing to filter by");
});

test("clearing the filter shows all prep: every prep day, then what isn't scheduled", () => {
  const cleared = activeFilter(week, { filter: null, on: week.today });
  assert.equal(cleared, null);
  assert.deepEqual(keys(cleared), [
    ["Sunday · Today", "2027-01-03", ["rice", "chicken"]],
    ["Wednesday", "2027-01-06", ["rice"]],
    [NOT_SCHEDULED, null, ["jam"]],
  ]);
  assert.deepEqual(
    prepSections({ ...week, unscheduled: [] }, null).map((s) => s.title),
    ["Sunday · Today", "Wednesday"],
    "no empty Not scheduled part",
  );
});

test("the other prep day can be picked, and shows alone", () => {
  const picked = activeFilter(week, { filter: "2027-01-06", on: week.today });
  assert.deepEqual(keys(picked), [["Wednesday", "2027-01-06", ["rice"]]]);
});

test("a picked filter holds for the day; the next day, or once its prep day has passed, the suggested one is back", () => {
  const monday: PrepWeek = { ...week, today: "2027-01-04", days: [day("2027-01-06", "Wednesday", "", ["rice"]), day("2027-01-10", "Sunday", "", ["rice"])] };
  assert.equal(activeFilter(monday, { filter: null, on: "2027-01-03" }), "2027-01-06", "cleared yesterday");
  assert.equal(activeFilter(monday, { filter: "2027-01-03", on: "2027-01-04" }), "2027-01-06", "a prep day no longer listed");
  assert.equal(activeFilter(monday, { filter: "2027-01-10", on: "2027-01-04" }), "2027-01-10");
});

test("a prep day's filter says when it is", () => {
  assert.equal(dayTitle({ label: "Sunday", when: "Today" }), "Sunday · Today");
  assert.equal(dayTitle({ label: "Wednesday", when: "" }), "Wednesday");
});
