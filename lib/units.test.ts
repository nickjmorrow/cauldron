import test from "node:test";
import assert from "node:assert/strict";
import { formatAmount, formatAmountPlain, hintGrams, nearStandard, parseServing } from "./units.ts";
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

test("grams close to a round US amount name it", () => {
  // Exact: an ounce is 28.35 g, a pound 453.6 g.
  assert.equal(nearStandard(454), "1 lb");
  assert.equal(nearStandard(680), "1 1/2 lb");
  assert.equal(nearStandard(567), "1 1/4 lb");
  assert.equal(nearStandard(907), "2 lb");
  assert.equal(nearStandard(113), "4 oz");
  assert.equal(nearStandard(340), "12 oz");
  assert.equal(nearStandard(28), "1 oz");
  assert.equal(nearStandard(1361), "3 lb");
});

test("the US amount shows only within 3% of it", () => {
  // 3% of a pound is 13.6 g: 440 to 467 g.
  assert.equal(nearStandard(440), "1 lb");
  assert.equal(nearStandard(467), "1 lb");
  assert.equal(nearStandard(439), null);
  assert.equal(nearStandard(468), null);
  // 3% of 8 oz (226.8 g) is 6.8 g.
  assert.equal(nearStandard(220), "8 oz");
  assert.equal(nearStandard(219), null);
  assert.equal(nearStandard(234), null);
});

test("grams near no round US amount, or under an ounce, name nothing", () => {
  for (const grams of [530, 100, 150, 200, 250, 500, 1000, 5000]) assert.equal(nearStandard(grams), null, `${grams} g`);
  for (const grams of [0, 1, 5, 14, 20, 27]) assert.equal(nearStandard(grams), null, `${grams} g`);
});

test("butter is measured in sticks, and only butter", () => {
  assert.equal(nearStandard(113, "Unsalted butter"), "1 stick");
  assert.equal(nearStandard(57, "butter"), "1/2 stick");
  assert.equal(nearStandard(170, "Butter, salted"), "1 1/2 sticks");
  assert.equal(nearStandard(227, "butter"), "2 sticks");
  assert.equal(nearStandard(284, "butter"), "10 oz");
  assert.equal(nearStandard(100, "butter"), null);
  for (const other of ["Peanut butter", "Buttermilk", "Butternut squash", "Butter beans", "Almond butter"]) assert.equal(nearStandard(113, other), "4 oz", other);
});

test("a formatted weight carries the US amount it rounds to", () => {
  assert.equal(formatAmount({ amount: 453.6, unit: "g" }), "455 g (~1 lb)");
  assert.equal(formatAmount({ amount: 85, unit: "g" }), "85 g (~3 oz)");
  assert.equal(formatAmount({ amount: 1360, unit: "g" }), "1.36 kg (~3 lb)");
  assert.equal(formatAmount({ amount: 113, unit: "g" }, "Butter"), "115 g (~1 stick)");
  assert.equal(formatAmount({ amount: 530, unit: "g" }), "530 g");
  assert.equal(formatAmount({ amount: 454, unit: "ml" }), "455 ml (2 cups)");
  assert.equal(formatAmountPlain({ amount: 453.6, unit: "g" }), "455 g");
});

test("grams in a written line get the US amount, unless the line already gives one", () => {
  assert.equal(hintGrams("454 g ground beef"), "454 g (~1 lb) ground beef");
  assert.equal(hintGrams("340g sugar + 240g water"), "340g (~12 oz) sugar + 240g water");
  assert.equal(hintGrams("1.36 kg pork shoulder"), "1.36 kg (~3 lb) pork shoulder");
  assert.equal(hintGrams("227 g butter (1 cup), softened"), "227 g (~2 sticks) butter (1 cup), softened");
  assert.equal(hintGrams("227 g", "Butter"), "227 g (~2 sticks)");
  assert.equal(hintGrams("100 g baby carrots"), "100 g baby carrots");
  // Already a US weight, a weight in brackets, a range.
  assert.equal(hintGrams("680 g beef (1.5 lb)"), "680 g beef (1.5 lb)");
  assert.equal(hintGrams("57 g unsalted butter (1/2 stick)"), "57 g unsalted butter (1/2 stick)");
  assert.equal(hintGrams("4 thighs (about 454 g)"), "4 thighs (about 454 g)");
  assert.equal(hintGrams("400-454 g squash"), "400-454 g squash");
  assert.equal(hintGrams(hintGrams("454 g ground beef")), "454 g (~1 lb) ground beef");
  assert.equal(hintGrams("2 eggs"), "2 eggs");
});
