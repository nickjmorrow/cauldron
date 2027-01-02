import test from "node:test";
import assert from "node:assert/strict";
import { ingredientLine, recipeLayout, runs } from "./recipe-view.ts";

// Made-up recipe lines in the shape recipes are written in.
const links = new Map([["flatbread", 7]]);
const words = (r: { text: string }[]) => r.map((x) => x.text).join("");
const line = (text: string) => {
  const l = ingredientLine(text, links);
  return [l.amount, words(l.runs), words(l.note), l.optional];
};

test("an ingredient line splits into amount, thing and note, whatever the amount looks like", () => {
  assert.deepEqual(line("680 g lentils (1.5 lb)"), ["680 g", "lentils (1.5 lb)", "", false]);
  assert.deepEqual(line("**2 1/4** cups (270 g) flour — spoon it in"), ["2 1/4 cups (270 g)", "flour", "spoon it in", false]);
  assert.deepEqual(line("optional: **50 g** walnuts"), ["50 g", "walnuts", "", true]);
  assert.deepEqual(line("about 950 g broth (4 cups)"), ["about 950 g", "broth (4 cups)", "", false]);
  assert.deepEqual(line("1 can (411 g, 14.5 oz) tomatoes"), ["1 can (411 g, 14.5 oz)", "tomatoes", "", false]);
  assert.deepEqual(line("3 medium carrots"), ["3", "medium carrots", "", false]);
  assert.deepEqual(line("1-2 peppers, minced"), ["1-2", "peppers, minced", "", false]);
  assert.deepEqual(line("30 g (2 Tbsp) of [[Flatbread]]"), ["30 g (2 Tbsp)", "Flatbread", "", false]);
  assert.deepEqual(line("diced onion (1/2, about 75 g)"), ["", "diced onion (1/2, about 75 g)", "", false]);
  assert.deepEqual(line("2\u2009½ cups oats"), ["2\u2009½ cups", "oats", "", false]);
});

test("times, temperatures and until-cues are marked; links keep where they go", () => {
  const got = runs("Simmer **10-12 min** at 375°F, until thick and glossy. See [[Flatbread]] or [a page](https://example.com/x).", links);
  assert.deepEqual(
    got.filter((r) => r.time).map((r) => [r.text, !!r.bold]),
    [
      ["10-12 min", true],
      ["375°F", false],
    ],
  );
  assert.deepEqual(
    got.filter((r) => r.cue).map((r) => r.text),
    ["until thick and glossy"],
  );
  assert.equal(got.find((r) => r.mealId)?.mealId, 7);
  assert.equal(got.find((r) => r.url)?.url, "https://example.com/x");
  assert.equal(words(got), "Simmer 10-12 min at 375°F, until thick and glossy. See Flatbread or a page.");
});

const recipe = {
  summary: "A made-up stew.\n**serves 4 · ~20 min active · ~1 hr total**",
  serves: "4",
  activeTime: "",
  totalTime: "",
  ingredients: [
    { group: "stew", text: "200 g lentils", buy: "lentils" },
    { group: "to finish", text: "1 lemon", buy: "lemon" },
  ],
  sections: [
    { title: "notes", body: "- a note" },
    { title: "instructions", body: "- **1. Warm the pot.** Heat it **2 min**.\n  - A wide pot helps.\n- Add **everything** at once." },
    { title: "issues with last time", body: "- too thin" },
    { title: "log", body: "" },
  ],
};

test("instructions become numbered steps with their names; the summary's fact line becomes the facts", () => {
  const got = recipeLayout(recipe, links);
  assert.deepEqual(got.facts, ["serves 4", "~20 min active", "~1 hr total"]);
  assert.deepEqual(
    got.summary.map((l) => words(l.runs)),
    ["A made-up stew."],
  );
  assert.deepEqual(
    got.ingredients.map((g) => [g.title, g.lines.length]),
    [
      ["stew", 1],
      ["to finish", 1],
    ],
  );
  assert.deepEqual(
    got.blocks.map((b) => [b.id, b.kind, b.open, b.warning]),
    [
      ["issues-with-last-time", "bullets", true, true],
      ["notes", "bullets", false, false],
      ["instructions", "steps", true, false],
    ],
  );
  const [first, second] = got.blocks[2].steps;
  assert.deepEqual([first.number, first.title, words(first.runs), first.notes.map((n) => words(n.runs))], [1, "Warm the pot", "Heat it 2 min.", ["A wide pot helps."]]);
  assert.deepEqual([second.number, second.title, words(second.runs)], [2, "", "Add everything at once."]);
});

test("an amount made of two stays together, and a step name may end with a space", () => {
  assert.equal(ingredientLine("1 cup + 2 Tablespoons (133 g) cake flour", new Map()).amount, "1 cup + 2 Tablespoons (133 g)");
  const layout = recipeLayout(
    { summary: "", serves: "", activeTime: "", totalTime: "", ingredients: [], sections: [{ title: "Instructions", body: "- **Combine. **Whisk it." }] },
    new Map(),
  );
  assert.equal(layout.blocks[0].steps[0].title, "Combine");
});
