import assert from "node:assert/strict";
import { test } from "node:test";
import { reasonColor } from "./reason-color.ts";

test("a reason's colour is stable, ignores case and stays in 1 to 6", () => {
  assert.equal(reasonColor("Dinner"), reasonColor("dinner"));
  assert.equal(reasonColor("Lemon pasta"), reasonColor("Lemon pasta"));
  for (const r of ["Dinner", "Breakfast", "Snacks", "Later", "A party", "", "Crème brûlée"]) {
    const n = reasonColor(r);
    assert.ok(n >= 1 && n <= 6, `${r} gave ${n}`);
  }
});

test("matches the apps' hash (djb2 over the lowercased UTF-8)", () => {
  // djb2("a") = 5381 * 33 + 97 = 177670; 177670 % 6 = 4, so colour 5.
  assert.equal(reasonColor("A"), 5);
});
