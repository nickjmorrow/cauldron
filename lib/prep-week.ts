// The week's prep as a checklist, worked out from the components (lib/components.ts): what to make or take out of
// the freezer on each prep day, how much, and which meals it's for. Two prep days: Sunday makes what Sunday to
// Tuesday eat, Wednesday what Wednesday to Saturday eat. What's shown is the next two prep days from today, which
// cross into next week from Thursday on. A component no usual meal eats (none eaten a week) gets no task.
// - Made to order (scales): each prep day makes what its days eat, in whole servings; one that keeps a week or more
//   is made once, on Sunday, for the week.
// - A fixed batch that lasts under a week is made on each prep day, as many batches as its days need.
// - A fixed batch that lasts longer is made on the Sunday of the weeks it's due (every 1, 2 or 4 weeks, spread so
//   they don't all land in one week). When it keeps less than that and freezes, what the first days eat stays in the
//   fridge, the rest is frozen in single servings, and each prep day after moves the next days' servings to the
//   fridge. When it neither keeps nor freezes, the task says it will go off.
import { getDb } from "./db.ts";
import { KIND_TITLES, KINDS, listComponents, lineAmount, listWords, stepText, type Component, type Kind } from "./components.ts";

const WEEK = 7;
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
// The prep days, as days from Sunday, and how many days each one covers.
const PREP_DAYS = [
  { offset: 0, covers: 3 },
  { offset: 3, covers: 4 },
] as const;
const CYCLES = [4, 2, 1];

// action: make a batch, or move frozen servings to the fridge. group: the component's kind. text: what to do, with
// amounts. amounts: each ingredient's amount on its own line. servings: servings made or moved. forText: the meals it's
// for and how much of it the week eats. note: anything else to know (what to freeze). warning: something that doesn't
// add up (it goes off before it's eaten). kind is the action again, for apps that read it from before.
export type PrepTask = {
  key: string;
  componentId: number;
  name: string;
  group: Kind;
  action: "make" | "thaw";
  kind: "make" | "thaw";
  text: string;
  amounts: string[];
  servings: number;
  containers: number;
  container: string;
  forMeals: { mealId: number; name: string; slot: string; timesPerWeek: number }[];
  forText: string;
  note: string;
  warning: string;
  done: boolean;
};
// week: the Sunday of the week the day belongs to, which a tick is saved under. when: "Today", "Tomorrow" or "".
// groups: the day's tasks by kind (meats, vegetables, starches, sauces, other), frozen things first in each.
export type PrepDay = { week: string; date: string; label: string; when: string; covers: string; tasks: PrepTask[]; groups: { kind: Kind; title: string; tasks: PrepTask[] }[] };
// The next two prep days, today's included. week is the first one's.
export type PrepWeek = { week: string; today: string; days: PrepDay[] };

const pad = (n: number) => String(n).padStart(2, "0");
// A date as YYYY-MM-DD in the server's own time zone (the kitchen's).
export const dayString = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const longDate = (d: Date) => d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
export const sundayOf = (d: Date) => addDays(d, -d.getDay());
// Weeks since a Sunday long ago, so every-2-weeks batches alternate the same way whoever asks.
const weekNumber = (sunday: Date) => Math.round((Date.UTC(sunday.getFullYear(), sunday.getMonth(), sunday.getDate()) - Date.UTC(1970, 0, 4)) / 86_400_000 / WEEK);
const span = (from: number, days: number) => `${DAY_NAMES[from].slice(0, 3)}–${DAY_NAMES[(from + days - 1) % WEEK].slice(0, 3)}`;
// Whole servings, never fewer than what's eaten.
const whole = (n: number) => Math.max(1, Math.ceil(n - 0.05));
const servingsWord = (n: number) => `${n} ${n === 1 ? "serving" : "servings"}`;
const timesWord = (n: number) => {
  const r = Math.round(n * 10) / 10;
  return `${r} ${r === 1 ? "time" : "times"} a week`;
};

// "For Chicken Thighs (Dinner, 2 times a week) and Wraps (Lunch, 2.3 times a week): 4.3 servings a week."
export function forText(c: Pick<Component, "meals" | "perWeek">): string {
  const eaten = c.meals.filter((m) => m.timesPerWeek > 0);
  const meals = eaten.map(
    (m) => `${m.name} (${[m.slot, timesWord(m.timesPerWeek), m.servings !== 1 && `${Math.round(m.servings * 100) / 100} servings each`].filter(Boolean).join(", ")})`,
  );
  return `For ${listWords(meals)}: ${Math.round(c.perWeek * 10) / 10} servings a week.`;
}

// The tasks of the week starting on this Sunday, before any are ticked.
export function planWeek(components: Component[], sunday: Date): PrepDay[] {
  const days = PREP_DAYS.map(({ offset, covers }) => ({
    week: dayString(sunday),
    date: dayString(addDays(sunday, offset)),
    label: DAY_NAMES[offset],
    when: "",
    covers: span(offset, covers),
    tasks: [] as PrepTask[],
    groups: [] as PrepDay["groups"],
  }));
  const eaten = components.filter((c) => c.perWeek > 0);
  // Which week of its cycle each multi-week batch lands on, spread across the ones with the same cycle.
  // A fixed batch is made every 1, 2 or 4 weeks: whichever is nearest to how long it lasts.
  const cycleOf = (c: Component) =>
    c.scales || !c.batchServings ? 1 : CYCLES.reduce((best, w) => (Math.abs(c.batchServings! / c.perWeek - w) < Math.abs(c.batchServings! / c.perWeek - best) ? w : best));
  const slot = new Map<number, number>();
  const seen = new Map<number, number>();
  for (const c of eaten.toSorted((a, b) => a.id - b.id)) {
    const weeks = cycleOf(c);
    if (weeks > 1) {
      slot.set(c.id, seen.get(weeks) ?? 0);
      seen.set(weeks, (seen.get(weeks) ?? 0) + 1);
    }
  }
  const base = (c: Component, day: PrepDay, action: "make" | "thaw") => ({
    key: `${action}:c${c.id}:${day.label}`,
    componentId: c.id,
    name: c.name,
    group: c.kind,
    action,
    kind: action,
    forMeals: c.meals.filter((m) => m.timesPerWeek > 0).map(({ mealId, name, slot, timesPerWeek }) => ({ mealId, name, slot, timesPerWeek })),
    forText: forText(c),
    container: c.container,
    done: false,
  });
  const make = (day: PrepDay, c: Component, servings: number, note = "", warning = "") =>
    day.tasks.push({
      ...base(c, day, "make"),
      text: stepText(c, servings),
      amounts: c.ingredients.map((i) => lineAmount(i, servings).text),
      servings,
      containers: c.perContainer ? Math.ceil(servings / c.perContainer - 1e-9) : 0,
      note,
      warning,
    });
  // madeOn: the Sunday the batch being thawed was made, so the step says where the frozen servings came from.
  const thaw = (day: PrepDay, c: Component, servings: number, madeOn: Date) =>
    day.tasks.push({
      ...base(c, day, "thaw"),
      text: `Move ${servingsWord(servings)} of ${c.name} from the freezer to the fridge, to thaw for ${day.covers}. ${
        dayString(madeOn) === dayString(sunday) ? "It's from the batch made this Sunday" : `It's from the batch made on ${longDate(madeOn)}`
      } (${plural(c.batchServings!, "serving")}, frozen one serving to a container).`,
      amounts: [],
      servings,
      containers: servings,
      note: "",
      warning: "",
    });
  const need = (c: Component, i: number) => (c.perWeek * PREP_DAYS[i].covers) / WEEK;

  for (const c of eaten) {
    if (c.scales) {
      if (c.keepsDays >= WEEK) make(days[0], c, whole(c.perWeek), `For the whole week: it keeps ${c.keepsDays} days.`);
      else
        for (const [i, day] of days.entries())
          make(
            day,
            c,
            whole(need(c, i)),
            "",
            c.keepsDays > 0 && c.keepsDays < PREP_DAYS[i].covers ? `It keeps ${c.keepsDays} days, less than the ${PREP_DAYS[i].covers} days this covers.` : "",
          );
      continue;
    }
    const batch = c.batchServings!;
    const lastsDays = (batch / c.perWeek) * WEEK;
    if (lastsDays < WEEK) {
      for (const [i, day] of days.entries()) {
        const batches = Math.ceil(need(c, i) / batch - 1e-9);
        make(day, c, batches * batch, batches > 1 ? `${batches} batches.` : "");
      }
      continue;
    }
    const weeks = cycleOf(c);
    const due = weekNumber(sunday) % weeks === (slot.get(c.id) ?? 0) % weeks;
    // Made every `weeks`, a batch may be a little short of what those weeks eat, or leave some over.
    const gap = batch - c.perWeek * weeks;
    const fit =
      gap < -0.5
        ? `A batch is ${servingsWord(Math.round(-gap))} short of what ${weeks === 1 ? "a week eats" : `${weeks} weeks eat`}: make a bigger batch, or eat it less often.`
        : "";
    const keeps = c.keepsDays === 0 || c.keepsDays >= lastsDays;
    if (keeps || !c.freezes) {
      if (due)
        make(
          days[0],
          c,
          batch,
          `One batch lasts about ${Math.round(lastsDays)} days${c.keepsDays === 0 ? "; how long it keeps isn't stored" : ""}.`,
          [keeps ? "" : `It keeps ${c.keepsDays} days but a batch lasts about ${Math.round(lastsDays)}: make a smaller batch, or mark it as one that freezes.`, fit]
            .filter(Boolean)
            .join(" "),
        );
      continue;
    }
    // Keeps less than a batch lasts, and freezes: fridge what the first days eat, freeze the rest in single servings.
    const fridge = whole(need(c, 0));
    const madeOn = addDays(sunday, -WEEK * ((((weekNumber(sunday) - (slot.get(c.id) ?? 0)) % weeks) + weeks) % weeks));
    if (due) make(days[0], c, batch, `Keep ${servingsWord(fridge)} in the fridge and freeze the other ${Math.max(0, batch - fridge)} in single-serving containers.`, fit);
    else thaw(days[0], c, fridge, madeOn);
    thaw(days[1], c, whole(need(c, 1)), madeOn);
  }
  for (const day of days) {
    day.tasks.sort((a, b) => KINDS.indexOf(a.group) - KINDS.indexOf(b.group) || (a.action === b.action ? a.name.localeCompare(b.name) : a.action === "thaw" ? -1 : 1));
    day.groups = KINDS.map((kind) => ({ kind, title: KIND_TITLES[kind], tasks: day.tasks.filter((t) => t.group === kind) })).filter((g) => g.tasks.length > 0);
  }
  return days;
}

// The next two prep days from today (today's included), with what's been ticked.
export function prepWeek(now = new Date(), components: Component[] = listComponents()): PrepWeek {
  const today = dayString(now);
  const tomorrow = dayString(addDays(now, 1));
  const sunday = sundayOf(now);
  const days = [...planWeek(components, sunday), ...planWeek(components, addDays(sunday, WEEK))].filter((d) => d.date >= today).slice(0, PREP_DAYS.length);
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
