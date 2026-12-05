// Supplements: pills and powders taken on a schedule rather than eaten in a meal. Each says what it is, how much is
// taken each time, how many times a day, and when. The ones being taken add their nutrients to every day, whatever the version, so the day's totals,
// the upper limits and suggested fixes all see them.
import { getDb } from "./db.ts";
import { sum } from "./compute.ts";
import { NUTRIENTS, type NutrientKey, type Nutrients } from "./nutrients.ts";
import type { Ceilings } from "./guardrails.ts";

// Named by what you're doing, not by the clock. A supplement taken more than once a day sits under its first time.
export const TIMES = [
  { value: "breakfast", label: "Breakfast" },
  { value: "dinner", label: "Dinner" },
  { value: "bedtime", label: "Bedtime" },
] as const;
// The clock names the times had before; still accepted from callers that send them.
const OLD_TIMES: Record<string, Time> = { morning: "breakfast", afternoon: "dinner", evening: "dinner" };
export const STATUSES = [
  { value: "taking", label: "Taking" },
  { value: "sometimes", label: "Sometimes" },
  { value: "stopped", label: "Stopped" },
  // Not taken: an idea to consider, with the reason in its note.
  { value: "suggested", label: "Suggested" },
] as const;
export type Time = (typeof TIMES)[number]["value"];
export type SupplementStatus = (typeof STATUSES)[number]["value"];

// product: the brand and strength ("Acme, 600 mg capsule"). amount: how much each time ("1 capsule"). perDay: how many
// times a day. withFood: it needs a meal. note: anything else about when or how. reason: why it was stopped.
// nutrients: what a whole day of it adds.
export type SupplementInput = {
  name: string;
  product: string;
  amount: string;
  perDay: number;
  time: Time;
  withFood: boolean;
  note: string;
  status: SupplementStatus;
  reason: string;
  nutrients: Nutrients;
};
export type Supplement = SupplementInput & { id: number };

const MAX_NAME = 120;
const MAX_TEXT = 300;
const MAX_PER_DAY = 12;
const TEXT_FIELDS = ["product", "amount", "note", "reason"] as const;
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

// Checks a supplement that came from outside (a form or the API). Returns it cleaned, or what was wrong.
export function parseSupplement(input: unknown): SupplementInput | { error: string } {
  if (!isObject(input)) return { error: "Send a JSON object." };
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) return { error: "A supplement needs a name." };
  if (name.length > MAX_NAME) return { error: `name is longer than ${MAX_NAME} characters.` };
  const out: SupplementInput = { name, product: "", amount: "", perDay: 1, time: "breakfast", withFood: false, note: "", status: "taking", reason: "", nutrients: {} };
  for (const field of TEXT_FIELDS) {
    if (input[field] === undefined) continue;
    if (typeof input[field] !== "string") return { error: `${field} must be text.` };
    if (input[field].trim().length > MAX_TEXT) return { error: `${field} is longer than ${MAX_TEXT} characters.` };
    out[field] = input[field].trim();
  }
  if (input.perDay !== undefined) {
    if (typeof input.perDay !== "number" || !Number.isInteger(input.perDay) || input.perDay < 1 || input.perDay > MAX_PER_DAY) {
      return { error: `perDay must be a whole number from 1 to ${MAX_PER_DAY}.` };
    }
    out.perDay = input.perDay;
  }
  if (input.withFood !== undefined) {
    if (typeof input.withFood !== "boolean") return { error: "withFood must be true or false." };
    out.withFood = input.withFood;
  }
  if (input.time !== undefined) {
    const value = typeof input.time === "string" ? (OLD_TIMES[input.time] ?? input.time) : input.time;
    const time = TIMES.find((t) => t.value === value);
    if (!time) return { error: `time must be one of ${TIMES.map((t) => t.value).join(", ")}.` };
    out.time = time.value;
  }
  if (input.status !== undefined) {
    const status = STATUSES.find((s) => s.value === input.status);
    if (!status) return { error: `status must be one of ${STATUSES.map((s) => s.value).join(", ")}.` };
    out.status = status.value;
  }
  if (input.nutrients !== undefined) {
    if (!isObject(input.nutrients)) return { error: 'nutrients must be an object of amounts, like {"vit_d": 1000}.' };
    for (const [key, value] of Object.entries(input.nutrients)) {
      const nutrient = NUTRIENTS.find((n) => n.key === key);
      if (!nutrient) return { error: `${key} isn't a nutrient. Use one of ${NUTRIENTS.map((n) => n.key).join(", ")}.` };
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return { error: `${nutrient.label} must be a number, 0 or more.` };
      if (value > 0) out.nutrients[nutrient.key] = value;
    }
  }
  return out;
}

type Row = Omit<Supplement, "nutrients" | "perDay" | "withFood"> & { nutrients: string; per_day: number; with_food: number };
const fromRow = ({ per_day, with_food, nutrients, ...row }: Row): Supplement => ({
  id: row.id,
  name: row.name,
  product: row.product,
  amount: row.amount,
  perDay: per_day,
  time: row.time,
  withFood: with_food === 1,
  note: row.note,
  status: row.status,
  reason: row.reason,
  nutrients: JSON.parse(nutrients) as Nutrients,
});

// In the order of the day, then by name.
export function listSupplements(): Supplement[] {
  const order = TIMES.map((t, i) => `WHEN '${t.value}' THEN ${i}`).join(" ");
  return (getDb().prepare(`SELECT * FROM supplements ORDER BY CASE time ${order} END, name COLLATE NOCASE`).all() as unknown as Row[]).map(fromRow);
}

export function getSupplement(id: number): Supplement | undefined {
  const row = getDb().prepare("SELECT * FROM supplements WHERE id = ?").get(id) as unknown as Row | undefined;
  return row && fromRow(row);
}

// Adds one, or replaces the one with this id. Throws when another supplement already has the name.
export function saveSupplement(input: SupplementInput, id?: number): Supplement {
  const db = getDb();
  const taken = db.prepare("SELECT id FROM supplements WHERE name = ?").get(input.name) as { id: number } | undefined;
  if (taken && taken.id !== id) throw new Error(`There is already a supplement called "${input.name}".`);
  const columns = ["name", "product", "amount", "per_day", "time", "with_food", "note", "status", "reason", "nutrients"];
  const values = [
    input.name,
    input.product,
    input.amount,
    input.perDay,
    input.time,
    input.withFood ? 1 : 0,
    input.note,
    input.status,
    input.reason,
    JSON.stringify(input.nutrients),
  ];
  if (id === undefined) {
    id = Number(db.prepare(`INSERT INTO supplements (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`).run(...values).lastInsertRowid);
  } else {
    db.prepare(`UPDATE supplements SET ${columns.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`).run(...values, id);
  }
  return getSupplement(id)!;
}

// Changes some fields of one supplement and leaves the rest; the change is checked like any outside input.
// Returns the supplement, or what was wrong.
export function changeSupplement(id: number, change: Record<string, unknown>): Supplement | { error: string } {
  const current = getSupplement(id);
  if (!current) return { error: "No supplement with that id." };
  const { id: _, ...fields } = current;
  const next = parseSupplement({ ...fields, ...change });
  if ("error" in next) return next;
  try {
    return saveSupplement(next, id);
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// How much and how often, in words: "1 capsule, twice a day".
export function dose(s: Pick<Supplement, "amount" | "perDay">): string {
  const often = s.perDay === 1 ? "once a day" : s.perDay === 2 ? "twice a day" : `${s.perDay} times a day`;
  return s.amount ? `${s.amount}, ${often}` : often;
}

export function removeSupplement(id: number): void {
  getDb().prepare("DELETE FROM supplements WHERE id = ?").run(id);
}

// What the supplements being taken add to every day.
export function supplementTotals(supplements: Supplement[] = listSupplements()): Nutrients {
  return sum(supplements.filter((s) => s.status === "taking").map((s) => s.nutrients));
}

export type Contribution = { key: NutrientKey; food: number; supplements: number; total: number; ceiling?: number; over: boolean };

// Each nutrient the supplements add to, next to what a day's food already gives and its upper limit, if it has one.
export function contributions(food: Nutrients, supplements: Nutrients, ceilings: Ceilings): Contribution[] {
  return NUTRIENTS.flatMap((n): Contribution[] => {
    const added = supplements[n.key] ?? 0;
    if (added <= 0) return [];
    const total = (food[n.key] ?? 0) + added;
    const ceiling = ceilings[n.key];
    return [{ key: n.key, food: food[n.key] ?? 0, supplements: added, total, ceiling, over: ceiling !== undefined && total > ceiling }];
  });
}
