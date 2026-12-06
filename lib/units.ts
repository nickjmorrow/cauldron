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

// "80 g", "1.2 kg", "30 ml (2 Tbsp)", "2 cups (480 ml)", "3" (pieces), "2 servings".
export function formatAmount({ amount, unit }: Amount): string {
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
