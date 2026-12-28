import test from "node:test";
import assert from "node:assert/strict";
import { parseSkipped, skippedValue, toggleMeal } from "./prep-filter.ts";

test("the meals left out are remembered as one value, and toggle one at a time", () => {
  assert.deepEqual(parseSkipped(undefined), []);
  assert.deepEqual(parseSkipped(""), []);
  assert.deepEqual(parseSkipped(skippedValue(["Lunch", "Tea, late"])), ["Lunch", "Tea, late"]);
  assert.deepEqual(parseSkipped("%"), [], "a broken value is nothing left out");
  assert.deepEqual(toggleMeal(["Lunch"], "Dinner"), ["Lunch", "Dinner"]);
  assert.deepEqual(toggleMeal(["Lunch", "Dinner"], "Lunch"), ["Dinner"]);
});
