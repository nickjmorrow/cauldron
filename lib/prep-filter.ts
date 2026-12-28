// What the Prep page shows: one list for one prep day, narrowed to the meals picked. The day is the next one (today's
// included) unless the other was picked today; the meals are all of the day's slots except the ones turned off, which
// the server leaves out (lib/prep-week.ts). No database here, so the web page's client code can use it; the apps mirror
// the day rule (apple/Planner/Planner.swift, PrepWeek).
import type { PrepDay, PrepWeek } from "./prep-week.ts";

// A prep day picked by hand, and the day it was picked on.
export type PrepChoice = { date: string; on: string };

// The prep day in force: the one picked by hand, until the day changes or it has passed; else the next one.
export function activeDay(week: Pick<PrepWeek, "today" | "days">, choice: PrepChoice | null): PrepDay | undefined {
  const picked = choice?.on === week.today ? week.days.find((d) => d.date === choice.date) : undefined;
  return picked ?? week.days[0];
}

// The web's cookie for the meals turned off on this browser.
export const SKIP_COOKIE = "cauldron_prep_skip";

export const skippedValue = (skipped: string[]) => skipped.map(encodeURIComponent).join(",");

export function parseSkipped(value: string | undefined): string[] {
  try {
    return (value ?? "").split(",").filter(Boolean).map(decodeURIComponent);
  } catch {
    return [];
  }
}

export const toggleMeal = (skipped: string[], meal: string) => (skipped.includes(meal) ? skipped.filter((m) => m !== meal) : [...skipped, meal]);
