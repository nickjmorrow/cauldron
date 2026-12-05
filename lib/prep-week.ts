// The week's prep as a checklist: which prep to do on which day, so every typical meal has what it needs, with ticks
// that start over each week. It's laid out from each meal's prep (lib/prep.ts) on two prep days: Sunday makes what
// the first half of the week eats, Wednesday what the second half eats. What's shown is the next two prep days from
// today, which cross into next week from Thursday on.
// - A batch made more often than weekly, or a weekly one that keeps less than a week, is made on both prep days, about
//   as much as the half week eats.
// - A weekly batch that keeps the week is made on Sunday. One frozen in portions (its task says so) that keeps less
//   than a week comes out of the freezer on Wednesday.
// - A batch made every 2 or 4 weeks is made on the Sunday of the weeks it's due, spread so they don't all land in one
//   week. When it's frozen in portions (its task says so), the portions for the next half week come out of the
//   freezer on each prep day.
import { getDb } from "./db.ts";
import { listPrep, type Prep } from "./prep.ts";

const WEEK = 7;
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// The prep days, as days from Sunday, and how many days each one covers.
const PREP_DAYS = [
  { offset: 0, covers: 3 },
  { offset: 3, covers: 4 },
] as const;
const FREEZES = /freez/i;

// make: cook or put together a batch. thaw: move portions from the freezer to the fridge.
export type PrepTask = { key: string; mealId: number; name: string; kind: "make" | "thaw"; text: string; note: string; done: boolean };
// week: the Sunday of the week the day belongs to, which a tick is saved under. when: "Today", "Tomorrow" or "".
export type PrepDay = { week: string; date: string; label: string; when: string; covers: string; tasks: PrepTask[] };
// The next two prep days, today's included. week is the first one's.
export type PrepWeek = { week: string; today: string; days: PrepDay[] };

const pad = (n: number) => String(n).padStart(2, "0");
// A date as YYYY-MM-DD in the server's own time zone (the kitchen's).
export const dayString = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const sundayOf = (d: Date) => addDays(d, -d.getDay());
// Weeks since a Sunday long ago, so every-2-weeks batches alternate the same way whoever asks.
const weekNumber = (sunday: Date) => Math.round((Date.UTC(sunday.getFullYear(), sunday.getMonth(), sunday.getDate()) - Date.UTC(1970, 0, 4)) / 86_400_000 / WEEK);
const servings = (n: number) => {
  const v = Math.max(1, Math.round(n));
  return `${v} ${v === 1 ? "serving" : "servings"}`;
};
const span = (from: number, days: number) => `${DAY_NAMES[from].slice(0, 3)}–${DAY_NAMES[(from + days - 1) % WEEK].slice(0, 3)}`;

// The tasks of the week starting on this Sunday, before any are ticked. Prep for meals not in the day is left out.
export function planWeek(preps: Prep[], sunday: Date): PrepDay[] {
  const days = PREP_DAYS.map(({ offset, covers }) => ({
    week: dayString(sunday),
    date: dayString(addDays(sunday, offset)),
    label: DAY_NAMES[offset],
    when: "",
    covers: span(offset, covers),
    tasks: [] as PrepTask[],
  }));
  const [first, second] = days;
  const inDay = preps.filter((p) => p.perWeek > 0).toSorted((a, b) => b.everyDays - a.everyDays || a.mealId - b.mealId);
  // Which of the weeks in its cycle each multi-week batch lands on, spread across the ones with the same cadence.
  const slot = new Map<number, number>();
  const seen = new Map<number, number>();
  for (const p of inDay.toSorted((a, b) => a.mealId - b.mealId))
    if (p.everyDays > WEEK) {
      const n = seen.get(p.everyDays) ?? 0;
      slot.set(p.mealId, n);
      seen.set(p.everyDays, n + 1);
    }
  const make = (day: PrepDay, p: Prep, note: string) =>
    day.tasks.push({ key: `make:${p.mealId}:${day.label}`, mealId: p.mealId, name: p.name, kind: "make", text: p.task, note, done: false });
  const thaw = (day: PrepDay, p: Prep, covers: number) =>
    day.tasks.push({
      key: `thaw:${p.mealId}:${day.label}`,
      mealId: p.mealId,
      name: p.name,
      kind: "thaw",
      text: "Move from the freezer to the fridge",
      note: servings((p.perWeek * covers) / WEEK),
      done: false,
    });

  for (const p of inDay) {
    const frozen = FREEZES.test(p.task);
    const short = p.keepsDays > 0 && p.keepsDays < WEEK;
    if (p.everyDays < WEEK || (p.everyDays === WEEK && short && !frozen)) {
      for (const [i, day] of days.entries()) make(day, p, `about ${servings((p.perWeek * PREP_DAYS[i].covers) / WEEK)}`);
    } else if (p.everyDays === WEEK) {
      make(first, p, short ? `keeps ${p.keepsDays} days: freeze what's for ${second.covers}` : "for the week");
      if (short) thaw(second, p, PREP_DAYS[1].covers);
    } else {
      const weeks = Math.round(p.everyDays / WEEK);
      const due = weekNumber(sunday) % weeks === (slot.get(p.mealId) ?? 0) % weeks;
      const lasts = p.keepsDays > 0 && !frozen && p.keepsDays < p.everyDays ? `; keeps ${p.keepsDays} days, so make less or freeze some` : "";
      if (due) make(first, p, `lasts ${weeks} weeks${lasts}`);
      else if (frozen) thaw(first, p, PREP_DAYS[0].covers);
      if (frozen) thaw(second, p, PREP_DAYS[1].covers);
    }
  }
  // Out of the freezer first, then the long jobs before the quick ones.
  for (const day of days) day.tasks.sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "thaw" ? -1 : 1));
  return days;
}

// The next two prep days from today (today's included), with what's been ticked.
export function prepWeek(now = new Date()): PrepWeek {
  const today = dayString(now);
  const tomorrow = dayString(addDays(now, 1));
  const sunday = sundayOf(now);
  const preps = listPrep();
  const days = [...planWeek(preps, sunday), ...planWeek(preps, addDays(sunday, WEEK))].filter((d) => d.date >= today).slice(0, PREP_DAYS.length);
  const ticked = getDb().prepare("SELECT key FROM prep_done WHERE week = ?");
  for (const day of days) {
    const done = new Set((ticked.all(day.week) as { key: string }[]).map((r) => r.key));
    for (const task of day.tasks) task.done = done.has(task.key);
    day.when = day.date === today ? "Today" : day.date === tomorrow ? "Tomorrow" : "";
  }
  return { week: days[0].week, today, days };
}

// Ticks a task of the week starting on this Sunday, or takes the tick back. Older weeks' ticks are dropped.
export function setPrepDone(week: string, key: string, done: boolean): void {
  const db = getDb();
  if (done) db.prepare("INSERT OR IGNORE INTO prep_done (week, key) VALUES (?, ?)").run(week, key);
  else db.prepare("DELETE FROM prep_done WHERE week = ? AND key = ?").run(week, key);
  db.prepare("DELETE FROM prep_done WHERE week < ?").run(dayString(addDays(sundayOf(new Date()), -WEEK)));
}

// Checks a tick that came from outside. Returns it cleaned, or what was wrong.
export function parsePrepDone(input: unknown): { week: string; key: string; done: boolean } | { error: string } {
  if (typeof input !== "object" || input === null) return { error: "Send a JSON object." };
  const { week, key, done } = input as Record<string, unknown>;
  if (typeof week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(week)) return { error: "week must be the week's Sunday, as YYYY-MM-DD." };
  if (typeof key !== "string" || !key || key.length > 100) return { error: "key must name a task of the week." };
  if (typeof done !== "boolean") return { error: "done must be true or false." };
  return { week, key, done };
}
