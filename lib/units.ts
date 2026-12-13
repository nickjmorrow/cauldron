// Amounts with units. An ingredient's serving is written by hand ("100 g", "1 cup (240 ml)", "1 large egg (50 g)",
// "2 Tbsp"); parseServing reads it into a number and one of a few units, so amounts can be added up and shown the
// same way everywhere. A serving it can't read gives null, and callers show the serving as written instead.

export type Unit = "g" | "ml" | "piece" | "serving";
export type Amount = { amount: number; unit: Unit };

// Kitchen measures, in millilitres.
const VOLUME: Record<string, number> = { tsp: 5, teaspoon: 5, tbsp: 15, tablespoon: 15, cup: 240, cups: 240 };
// Measures a metric weight in brackets is better than: "1 tbsp (14 g)" is 14 g, "2 scoops (90 g)" is 90 g.
const MEASURE_WORDS = new Set([...Object.keys(VOLUME), "scoop", "scoops"]);
// A stand-in serving for a meal stored as one block of totals.
const WHOLE_MEAL = /^1 meal$/i;

const num = (s: string) => Number(s);

export function parseServing(text: string): Amount | null {
  const t = text.trim();
  if (WHOLE_MEAL.test(t)) return { amount: 1, unit: "serving" };
  let m = /^(\d+(?:\.\d+)?)\s*(g|ml)$/i.exec(t);
  if (m) return { amount: num(m[1]), unit: m[2].toLowerCase() as Unit };
  m = /^(\d+(?:\.\d+)?)\s+([a-z]+)(?:\s+[a-z]+)*\s*(?:\((\d+(?:\.\d+)?)\s*(g|ml)\))?$/i.exec(t);
  if (!m) return null;
  const [, count, word, metric, metricUnit] = m;
  const w = word.toLowerCase();
  if (MEASURE_WORDS.has(w)) {
    if (metric) return { amount: num(metric), unit: metricUnit.toLowerCase() as Unit };
    if (VOLUME[w]) return { amount: num(count) * VOLUME[w], unit: "ml" };
    return null;
  }
  // "1 bagel (105 g)", "1 large egg (50 g)": counted things.
  return { amount: num(count), unit: "piece" };
}

// Rounds to what a kitchen scale or a jug shows: whole grams under 100, the nearest 5 above, and so on.
export function roundForKitchen(value: number, unit: Unit): number {
  if (unit === "piece" || unit === "serving") return Math.ceil(value - 0.05);
  if (value < 10) return Math.round(value * 2) / 2;
  if (value < 100) return Math.round(value);
  if (value < 1000) return Math.round(value / 5) * 5;
  return Math.round(value / 10) * 10;
}

// US amounts a weight in grams is shown beside when it's close to one: "454 g (~1 lb)". Only the round ones a
// package or an American recipe would name, so most weights get nothing; under an ounce there is none.
const GRAMS_PER_OUNCE = 28.3495;
const OUNCES_PER_POUND = 16;
const STANDARD_OUNCES = [1, 2, 3, 4, 6, 8, 10, 12, 14];
const STANDARD_POUNDS = [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6, 8, 10];
// Butter is sold in sticks of 4 oz, so butter gets sticks where it would get ounces or pounds.
const OUNCES_PER_STICK = 4;
const STANDARD_STICKS = [0.5, 1, 1.5, 2, 3, 4];
// "butter", not buttermilk or butternut, and not a nut butter or butter beans.
const BUTTER = /\bbutter\b/i;
const NOT_BUTTER = /\b(?:peanut|almond|cashew|nut|seed|sunflower|apple|cocoa|cacao|shea|cookie)\s+butter\b|\bbutter\s+(?:beans?|lettuce)\b/i;
// How far off the grams may be, as a share of the standard amount.
const STANDARD_TOLERANCE = 0.03;

const FRACTIONS: Record<string, string> = { "0.25": "1/4", "0.5": "1/2", "0.75": "3/4" };
// 1.5 -> "1 1/2", 0.5 -> "1/2", 2 -> "2".
function mixedNumber(n: number): string {
  const whole = Math.floor(n),
    part = FRACTIONS[String(n - whole)];
  if (!part) return String(n);
  return whole ? `${whole} ${part}` : part;
}

// The US amount these grams are close to ("1 lb", "12 oz", "1 1/2 sticks" for butter), or null. `of` is what is
// being weighed (an ingredient's name, or the line it's written in), only to tell butter.
export function nearStandard(grams: number, of = ""): string | null {
  const isButter = BUTTER.test(of) && !NOT_BUTTER.test(of);
  const standards: [ounces: number, label: string][] = [
    ...(isButter ? STANDARD_STICKS.map((n): [number, string] => [n * OUNCES_PER_STICK, `${mixedNumber(n)} ${n > 1 ? "sticks" : "stick"}`]) : []),
    ...STANDARD_OUNCES.map((n): [number, string] => [n, `${n} oz`]),
    ...STANDARD_POUNDS.map((n): [number, string] => [n * OUNCES_PER_POUND, `${mixedNumber(n)} lb`]),
  ];
  let best: { label: string; off: number } | null = null;
  for (const [ounces, label] of standards) {
    const off = Math.abs(grams / GRAMS_PER_OUNCE - ounces) / ounces;
    // Sticks come first, so on a tie (2 sticks and 8 oz are the same weight) butter keeps its sticks.
    if (off <= STANDARD_TOLERANCE && (!best || off < best.off)) best = { label, off };
  }
  return best ? best.label : null;
}

// " (~1 lb)" to put after a weight in grams, or nothing.
export function standardHint(grams: number, of = ""): string {
  const near = nearStandard(grams, of);
  return near ? ` (~${near})` : "";
}

// A line that already gives a US weight needs no second one.
const US_WEIGHT = /\b(?:oz|ounces?|lbs?|pounds?|sticks?)\b/i;
// "454 g", "350g", "1.5 kg"; not the end of a range or a fraction ("100-120 g", "1/2 g").
const GRAMS_IN_TEXT = /(?<![\d./,–-])(\d+(?:\.\d+)?)\s?(g|kg)\b/g;

// Text someone wrote ("454 g ground beef", a shopping quantity) with the hint after each weight in grams. Weights
// inside brackets are left alone: there the line leads with another measure ("1 bagel (105 g)"). `of` as above.
export function hintGrams(text: string, of = text): string {
  if (US_WEIGHT.test(text)) return text;
  return text.replace(GRAMS_IN_TEXT, (written: string, n: string, unit: string, at: number) => {
    const before = text.slice(0, at);
    if (before.split("(").length > before.split(")").length) return written;
    return written + standardHint(Number(n) * (unit === "kg" ? 1000 : 1), of);
  });
}

// "80 g", "454 g (~1 lb)", "1.2 kg", "30 ml (2 Tbsp)", "2 cups (480 ml)", "3" (pieces), "2 servings". `of` is the
// ingredient's name, as for nearStandard.
export function formatAmount(amount: Amount, of = ""): string {
  const text = formatAmountPlain(amount);
  return amount.unit === "g" ? text + standardHint(roundForKitchen(amount.amount, "g"), of) : text;
}

// The same without the US amount, for a weight that is itself inside brackets.
export function formatAmountPlain({ amount, unit }: Amount): string {
  const v = roundForKitchen(amount, unit);
  if (unit === "g") return v >= 1000 ? `${trim(v / 1000)} kg` : `${trim(v)} g`;
  if (unit === "ml") {
    if (v >= 1000) return `${trim(v / 1000)} l`;
    if (v < 60 && v >= 5) {
      const tbsp = Math.round((v / 15) * 2) / 2;
      return tbsp >= 1 ? `${trim(v)} ml (${trim(tbsp)} Tbsp)` : `${trim(v)} ml (${trim(Math.round(v / 5))} tsp)`;
    }
    if (v >= 120) {
      const cups = Math.round((v / 240) * 4) / 4;
      return `${trim(v)} ml (${trim(cups)} ${cups === 1 ? "cup" : "cups"})`;
    }
    return `${trim(v)} ml`;
  }
  if (unit === "serving") return `${v} ${v === 1 ? "serving" : "servings"}`;
  return String(v);
}

const trim = (n: number) => String(Math.round(n * 100) / 100);
