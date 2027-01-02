// A recipe laid out for reading while cooking: ingredient lines split into amount, thing and note; the instructions
// as numbered steps with their names; times, temperatures and "until …" cues marked. One place reads the stored text
// (which stays as written); the web page draws this and the apps get it as `layout` on GET /api/recipes/<id>.
// No database here.
import type { Recipe, RecipeSection } from "./recipes.ts";
import { hintGrams } from "./units.ts";

// A piece of a line and how to show it. time: a duration or temperature. cue: what done looks like ("until …").
export type Run = { text: string; bold?: boolean; time?: boolean; cue?: boolean; url?: string; mealId?: number };
export type Line = { runs: Run[]; depth: number };
export type IngredientLine = { amount: string; runs: Run[]; note: Run[]; optional: boolean };
export type IngredientGroup = { title: string; lines: IngredientLine[] };
export type Step = { number: number; title: string; runs: Run[]; notes: Line[] };
// kind: steps (numbered cards) or bullets. open: shown unfolded; the rest fold until wanted. warning: last time's
// trouble, shown before anything else.
export type Block = { id: string; title: string; kind: "steps" | "bullets"; open: boolean; warning: boolean; steps: Step[]; lines: Line[] };
export type RecipeLayout = { facts: string[]; summary: Line[]; ingredients: IngredientGroup[]; blocks: Block[] };
export type MealLinks = Map<string, number>; // lower-cased meal name -> id, for [[name]]

const STEP_TITLES = new Set(["instructions", "directions", "method", "steps"]);
const OPEN_TITLES = new Set(["prep", ...STEP_TITLES]);
const WARNING_TITLE = "issues with last time";

const TIME =
  /(?:(?:about |~)?\d+(?:[.,]\d+)?(?:[ -]\d\/\d)?(?:\s*(?:-|–|to)\s*\d+(?:[.,]\d+)?(?:[ -]\d\/\d)?)?[ -]?(?:seconds?|secs?|minutes?|mins?|hours?|hrs?|s)\b|\d{2,3}\s?°\s?[FC]?\b)/g;
const CUE = /\b[Uu]ntil [^.;:,()—]+/g;

// Splits a plain piece into times, cues and the rest. A time inside a cue stays a time.
function marked(text: string, base: Omit<Run, "text">): Run[] {
  const marks: { start: number; end: number; kind: "time" | "cue" }[] = [];
  for (const m of text.matchAll(TIME)) marks.push({ start: m.index, end: m.index + m[0].length, kind: "time" });
  for (const m of text.matchAll(CUE)) {
    let start = m.index;
    const end = start + m[0].trimEnd().length;
    for (const t of marks.filter((x) => x.kind === "time" && x.start >= start && x.start < end).toSorted((a, b) => a.start - b.start)) {
      if (t.start > start) marks.push({ start, end: t.start, kind: "cue" });
      start = t.end;
    }
    if (end > start) marks.push({ start, end, kind: "cue" });
  }
  const runs: Run[] = [];
  let at = 0;
  for (const mark of marks.toSorted((a, b) => a.start - b.start)) {
    if (mark.start < at) continue;
    if (mark.start > at) runs.push({ ...base, text: text.slice(at, mark.start) });
    runs.push({ ...base, [mark.kind]: true, text: text.slice(mark.start, mark.end) });
    at = mark.end;
  }
  if (at < text.length) runs.push({ ...base, text: text.slice(at) });
  return runs;
}

// **bold**, [text](https://…), a bare address and [[meal name]]; everything else as written, times and cues marked.
export function runs(text: string, links: MealLinks, bold = false): Run[] {
  return text.split(/(\*\*[^*]+\*\*|\[\[[^\]]+\]\]|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s)]+)/g).flatMap((part): Run[] => {
    if (!part) return [];
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return runs(part.slice(2, -2), links, true);
    const base = bold ? { bold: true } : {};
    if (part.startsWith("[[")) {
      const name = part.slice(2, -2);
      const mealId = links.get(name.toLowerCase());
      return [{ ...base, text: name, ...(mealId ? { mealId } : {}) }];
    }
    const link = part.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
    if (link) return [{ ...base, text: link[1], url: link[2] }];
    if (/^https?:\/\//.test(part)) return [{ ...base, text: new URL(part).hostname.replace(/^www\./, ""), url: part }];
    return marked(part, base);
  });
}

// "- item" lines, nested by two spaces; a line that isn't a bullet continues the one above it as its own line.
function bulletLines(body: string): { text: string; depth: number }[] {
  const out: { text: string; depth: number }[] = [];
  for (const raw of body.split("\n")) {
    if (!raw.trim()) continue;
    const bullet = raw.match(/^( *)- (.*)$/);
    if (bullet) out.push({ text: bullet[2].trim(), depth: Math.floor(bullet[1].length / 2) });
    else out.push({ text: raw.trim(), depth: out.length ? out[out.length - 1].depth + 1 : 0 });
  }
  return out;
}

const NUMBER = String.raw`(?:\d+(?:[.,]\d+)?(?:\s*\/\s*\d+)?(?:[\s-]+\d\/\d)?\s?[½¼¾⅓⅔⅛]?|[½¼¾⅓⅔⅛])`;
const UNIT = String.raw`(?:(?:g|kg|ml|L|lbs?|oz|cups?|[Tt]bsp|tsp|[Tt]easpoons?|[Tt]ablespoons?|cans?|cloves?|ribs?|sticks?|slices?|pinch)\b\.?)`;
const AMOUNT = new RegExp(String.raw`^(?:about |~)?${NUMBER}(?:\s*(?:-|–|to)\s*${NUMBER})?(?:\s*${UNIT})?(?:\s*\+\s*${NUMBER}(?:\s*${UNIT})?)?(?:\s*\([^)]*\))?(?=\s|$)`);

// "**2 1/4** cups (270 g) flour — spoon it" → amount "2 1/4 cups (270 g)", thing "flour", note "spoon it". A line that
// doesn't start with an amount is all thing.
export function ingredientLine(text: string, links: MealLinks): IngredientLine {
  const optional = /^optional:\s*/i.test(text);
  let rest = text.replace(/^optional:\s*/i, "");
  const dash = rest.indexOf(" — ");
  const note = dash < 0 ? "" : rest.slice(dash + 3);
  if (dash >= 0) rest = rest.slice(0, dash);
  // The amount is read with the bold marks taken off; the same number of characters then comes off the marked line.
  const plain = rest.replaceAll("**", "");
  const amount = plain.match(AMOUNT)?.[0] ?? "";
  let cut = 0;
  for (let taken = 0; taken < amount.length; cut++) {
    if (rest.startsWith("**", cut)) cut++;
    else taken++;
  }
  // A bold amount leaves its closing marks behind.
  let thing = rest.slice(cut);
  if ((rest.slice(0, cut).split("**").length - 1) % 2 === 1) thing = thing.replace("**", "");
  thing = thing.trim().replace(/^of /, "");
  return { amount: amount.trim(), runs: runs(thing || (amount ? "" : rest), links), note: note ? runs(note, links) : [], optional };
}

const slug = (title: string) =>
  title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "section";

// "**3. Brown the beef.** Heat the oil…" → its name and the rest.
const STEP_NAME = /^\*\*\s*(?:\d+\.\s*)?([^*]+?)\.?\s*\*\*\s*(.*)$/;

function block(section: RecipeSection, id: string, links: MealLinks): Block {
  const title = section.title.trim();
  const key = title.toLowerCase();
  const kind = STEP_TITLES.has(key) ? ("steps" as const) : ("bullets" as const);
  const lines = bulletLines(section.body);
  const steps: Step[] = [];
  if (kind === "steps")
    for (const line of lines) {
      if (line.depth > 0 && steps.length > 0) {
        steps[steps.length - 1].notes.push({ runs: runs(line.text, links), depth: line.depth - 1 });
        continue;
      }
      // Only a bold opening that is a sentence of its own is a name; a bold word mid-sentence isn't.
      const named = line.text.match(/^\*\*\s*\d+\.|^\*\*[^*]+\.\s*\*\*/) ? line.text.match(STEP_NAME) : null;
      steps.push({ number: steps.length + 1, title: named?.[1] ?? "", runs: runs(named ? named[2] : line.text, links), notes: [] });
    }
  return {
    id,
    title: title.charAt(0).toUpperCase() + title.slice(1),
    kind,
    open: OPEN_TITLES.has(key) || key === WARNING_TITLE,
    warning: key === WARNING_TITLE,
    steps,
    lines: kind === "bullets" ? lines.map((l) => ({ runs: runs(l.text, links), depth: l.depth })) : [],
  };
}

const isFactLine = (line: string) => /^\*\*[^*]+\*\*$/.test(line) && line.includes("·");

export function recipeLayout(recipe: Pick<Recipe, "summary" | "serves" | "activeTime" | "totalTime" | "ingredients" | "sections">, links: MealLinks): RecipeLayout {
  const summary = recipe.summary
    .split("\n")
    .map((l) => l.replace(/^- /, "").trim())
    .filter(Boolean);
  // A summary's own bold "serves 6 · 35 min active · …" line says more than the fields, so it wins.
  const factLine = summary.find(isFactLine);
  const facts = factLine
    ? factLine
        .slice(2, -2)
        .split("·")
        .map((f) => f.trim())
        .filter(Boolean)
    : [recipe.serves && `serves ${recipe.serves}`, recipe.activeTime && `${recipe.activeTime} active`, recipe.totalTime && `${recipe.totalTime} total`].filter(Boolean);
  const groups = [...new Set(recipe.ingredients.map((i) => i.group))];
  const taken = new Set<string>(["ingredients"]);
  const blocks = recipe.sections
    .filter((s) => s.body.trim())
    .map((s) => {
      let id = slug(s.title);
      for (let n = 2; taken.has(id); n++) id = `${slug(s.title)}-${n}`;
      taken.add(id);
      return block(s, id, links);
    });
  return {
    facts: facts as string[],
    summary: summary.filter((l) => l !== factLine).map((l) => ({ runs: runs(l, links), depth: 0 })),
    ingredients: groups.map((title) => ({ title, lines: recipe.ingredients.filter((i) => i.group === title).map((i) => ingredientLine(hintGrams(i.text), links)) })),
    blocks: [...blocks.filter((b) => b.warning), ...blocks.filter((b) => !b.warning)],
  };
}
