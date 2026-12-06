import test from "node:test";
import assert from "node:assert/strict";
import { formatAmount, parseServing } from "./units.ts";
import { shareOfPart } from "./week.ts";

test("servings as written are read into an amount and a unit", () => {
  assert.deepEqual(parseServing("100 g"), { amount: 100, unit: "g" });
  assert.deepEqual(parseServing("1 cup (240 ml)"), { amount: 240, unit: "ml" });
  assert.deepEqual(parseServing("2 Tbsp"), { amount: 30, unit: "ml" });
  assert.deepEqual(parseServing("1 tbsp (14 g)"), { amount: 14, unit: "g" });
  assert.deepEqual(parseServing("2 scoops (90 g)"), { amount: 90, unit: "g" });
  assert.deepEqual(parseServing("1 large egg (50 g)"), { amount: 1, unit: "piece" });
  assert.deepEqual(parseServing("1 bagel (105 g)"), { amount: 1, unit: "piece" });
  assert.deepEqual(parseServing("1 meal"), { amount: 1, unit: "serving" });
  assert.equal(parseServing("a handful"), null);
});

test("amounts are shown the way a kitchen measures them", () => {
  assert.equal(formatAmount({ amount: 81.6, unit: "g" }), "82 g");
  assert.equal(formatAmount({ amount: 1234, unit: "g" }), "1.23 kg");
  assert.equal(formatAmount({ amount: 15, unit: "ml" }), "15 ml (1 Tbsp)");
  assert.equal(formatAmount({ amount: 480, unit: "ml" }), "480 ml (2 cups)");
  assert.equal(formatAmount({ amount: 240, unit: "ml" }), "240 ml (1 cup)");
  assert.equal(formatAmount({ amount: 2.3, unit: "piece" }), "3");
  assert.equal(formatAmount({ amount: 1, unit: "serving" }), "1 serving");
});

test("a part's options share 7 days; set ones take theirs first", () => {
  assert.deepEqual(shareOfPart([null, null, null, null]), [1.75, 1.75, 1.75, 1.75]);
  assert.deepEqual(shareOfPart([3, null, 0, null]), [3, 2, 0, 2]);
  assert.deepEqual(shareOfPart([5, 4, null]), [5, 4, 0]);
  assert.deepEqual(shareOfPart([7]), [7]);
});
