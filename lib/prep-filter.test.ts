import test from "node:test";
import assert from "node:assert/strict";
import { activeDay, parseSkipped, skippedValue, toggleMeal } from "./prep-filter.ts";
import type { PrepDay, PrepWeek } from "./prep-week.ts";

const day = (date: string, label: string): PrepDay => ({ week: "2027-01-03", date, label, when: "", covers: "", tasks: [], groups: [] });
const week: Pick<PrepWeek, "today" | "days"> = { today: "2027-01-03", days: [day("2027-01-03", "Sunday"), day("2027-01-06", "Wednesday")] };

test("the list shows the next prep day until the other is picked", () => {
  assert.equal(activeDay(week, null)?.date, "2027-01-03");
  assert.equal(activeDay(week, { date: "2027-01-06", on: week.today })?.date, "2027-01-06");
  assert.equal(activeDay({ ...week, days: [] }, null), undefined);
});

test("a picked prep day holds for the day; the next day, or once it has passed, the next prep day is back", () => {
  const monday = { today: "2027-01-04", days: [day("2027-01-06", "Wednesday"), day("2027-01-10", "Sunday")] };
  assert.equal(activeDay(monday, { date: "2027-01-10", on: "2027-01-03" })?.date, "2027-01-06", "picked yesterday");
  assert.equal(activeDay(monday, { date: "2027-01-03", on: "2027-01-04" })?.date, "2027-01-06", "a prep day no longer listed");
  assert.equal(activeDay(monday, { date: "2027-01-10", on: "2027-01-04" })?.date, "2027-01-10");
});

test("the meals left out are remembered as one value, and toggle one at a time", () => {
  assert.deepEqual(parseSkipped(undefined), []);
  assert.deepEqual(parseSkipped(""), []);
  assert.deepEqual(parseSkipped(skippedValue(["Lunch", "Tea, late"])), ["Lunch", "Tea, late"]);
  assert.deepEqual(parseSkipped("%"), [], "a broken value is nothing left out");
  assert.deepEqual(toggleMeal(["Lunch"], "Dinner"), ["Lunch", "Dinner"]);
  assert.deepEqual(toggleMeal(["Lunch", "Dinner"], "Lunch"), ["Dinner"]);
});
