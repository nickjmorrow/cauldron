// The usual week: how many times each option of the base day is eaten in a week. A part of a slot is eaten once a
// day, so its options share 7 days. An option can say how many times it's eaten (slot_options.times_per_week); one
// that doesn't gets an equal share of the days the others leave. With none set, that's 7/n each, as before.
import { getDb } from "./db.ts";
import type { Slot } from "./queries.ts";

const WEEK = 7;
export const MAX_TIMES = 21;

// times: as stored for each option of one part (null = not set). Returns each option's times a week, in order.
export function shareOfPart(times: (number | null)[]): number[] {
  const set = times.filter((t): t is number => t !== null);
  const unset = times.length - set.length;
  const left = Math.max(0, WEEK - set.reduce((a, b) => a + b, 0));
  return times.map((t) => t ?? (unset ? left / unset : 0));
}

// Times a week for every option of the base slots, by option id.
export function timesByOption(slots: Slot[]): Map<number, number> {
  const out = new Map<number, number>();
  for (const slot of slots)
    for (const part of slot.parts) {
      const shares = shareOfPart(part.options.map((o) => o.timesPerWeek ?? null));
      part.options.forEach((o, i) => out.set(o.optionId, shares[i]));
    }
  return out;
}

// Times a week each meal is eaten, by meal id: a meal in two options counts both.
export function timesByMeal(slots: Slot[]): Map<number, number> {
  const byOption = timesByOption(slots);
  const out = new Map<number, number>();
  for (const slot of slots) for (const part of slot.parts) for (const o of part.options) out.set(o.meal.id, (out.get(o.meal.id) ?? 0) + (byOption.get(o.optionId) ?? 0));
  return out;
}

// Sets how many times a week an option is eaten; null gives it back an equal share.
export function setTimesPerWeek(optionId: number, times: number | null): void {
  if (times !== null && !(Number.isFinite(times) && times >= 0 && times <= MAX_TIMES)) throw new Error(`Times a week must be from 0 to ${MAX_TIMES}.`);
  const changed = getDb().prepare("UPDATE slot_options SET times_per_week = ? WHERE id = ?").run(times, optionId).changes;
  if (!changed) throw new Error("No such option in the day.");
}
