// The week's prep as a checklist, worked out from the components (lib/components.ts): what to make or take out of
// the freezer on each prep day, how much, and which meals it's for. Two prep days: Sunday makes what Sunday to
// Tuesday eat, Wednesday what Wednesday to Saturday eat. What's shown is the next two prep days from today, which
// cross into next week from Thursday on. A component no usual meal eats (none eaten a week) gets no task.
// - Made to order (scales): each prep day makes what its days eat, in whole servings; one that keeps a week or more
//   is made once, on Sunday, for the week.
// - A fixed batch that lasts under a week is made on each prep day, as many batches as its days need.
// - A fixed batch that lasts longer and keeps that long (or doesn't freeze) is made on the Sunday of the weeks it's
//   due (every 1, 2 or 4 weeks, spread so they don't all land in one week); when it won't keep, the task says so.
// - One that freezes is thawed from the freezer batches recorded in the store (freezer_batches, written when a make
//   step is ticked), oldest first. When the freezer holds too little, the prep day makes a batch: what its days eat
//   stays in the fridge, the rest is frozen in single servings. No batch is ever assumed: nothing recorded, no thaw.
// Meals (the day's slots) can be left out of what's shown (forMealsPicked). The plan itself is always all meals', so
// ticks, batches and the freezer don't depend on what's shown.
import { getDb } from "./db.ts";
import type { ToolRef } from "./equipment.ts";
import { getOnlyDay } from "./queries.ts";
import { timesByMeal } from "./week.ts";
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
// for and how much of it the week eats. usedIn: those meals' names alone, for the row ("Wraps, Tacos and 2 more"). note: anything else to know (what to freeze). warning: something that doesn't
// add up (it goes off before it's eaten). kind is the action again, for apps that read it from before. short: the row's
// line, what to do and how much ("Make 6 servings · 3 jars · freeze 4"). recipeId, recipeName: the meal whose recipe
// says how it's made (lib/components.ts recipeOf), or null when none does and text is the only how-to.
export type PrepTask = {
  key: string;
  componentId: number;
  name: string;
  short: string;
  recipeId: number | null;
  recipeName: string | null;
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
  usedIn: string;
  note: string;
  warning: string;
  done: boolean;
  // Set when meals left out made this row's amount smaller: the whole step's line, which is what a tick counts for.
  allShort?: string;
  // A make step: servings it puts in the freezer. A thaw step: the recorded batches it takes servings from.
  frozen: number;
  from: { batchId: number; madeOn: string; servings: number }[];
  // The written how-to (lib/components.ts): steps in order, how it goes into each meal on the day, and the tools.
  steps: string[];
  serve: string;
  tools: ToolRef[];
};
// week: the Sunday of the week the day belongs to, which a tick is saved under. when: "Today", "Tomorrow" or "".
// groups: the day's tasks by kind (meats, vegetables, starches, sauces, other), frozen things first in each.
export type PrepDay = { week: string; date: string; label: string; when: string; covers: string; tasks: PrepTask[]; groups: { kind: Kind; title: string; tasks: PrepTask[] }[] };
// The next two prep days, today's included. week is the first one's. unscheduled: everything else that's made ahead,
// one row each, shaped like a task so it opens the same way (key "none:c<id>"; never ticked). slots: the day's meals,
// each of which can be left out.
export type PrepWeek = { week: string; today: string; slots: string[]; days: PrepDay[]; unscheduled: PrepTask[] };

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

// The meals a row says it's for, on one line: "Wraps", "Wraps and Tacos", "Wraps, Tacos and 2 more"; "" for none.
const USED_IN_NAMED = 2;
export function usedInLine(meals: string[]): string {
  if (meals.length <= USED_IN_NAMED) return listWords(meals);
  return `${meals.slice(0, USED_IN_NAMED).join(", ")} and ${meals.length - USED_IN_NAMED} more`;
}

// A recorded freezer batch and the servings it holds.
export type FrozenBatch = { batchId: number; madeOn: string; left: number; key: string };
// The freezer as it stood at the start of the week starting on this Sunday, by component, oldest batch first: what
// that week's own ticks took out is put back and the batches its ticks made are left out, so the week's plan doesn't
// change as it's ticked. made: the batches the week's ticked make steps recorded, by the step's key.
export function freezerAt(week: string): { stock: Map<number, FrozenBatch[]>; made: Map<string, FrozenBatch> } {
  const rows = getDb()
    .prepare(
      `SELECT b.id, b.component_id, b.made_on, b.week, b.key,
              b.servings - COALESCE((SELECT SUM(d.servings) FROM freezer_draws d WHERE d.batch_id = b.id AND d.week < ?), 0) AS left
       FROM freezer_batches b ORDER BY b.made_on, b.id`,
    )
    .all(week) as { id: number; component_id: number; made_on: string; week: string; key: string; left: number }[];
  const stock = new Map<number, FrozenBatch[]>();
  const made = new Map<string, FrozenBatch>();
  for (const r of rows) {
    const batch = { batchId: r.id, madeOn: r.made_on, left: r.left, key: r.key };
    if (r.week === week) made.set(r.key, batch);
    else if (r.week < week && r.left > 0) stock.set(r.component_id, [...(stock.get(r.component_id) ?? []), batch]);
  }
  return { stock, made };
}

const madeWords = (madeOn: string) => {
  const [y, m, d] = madeOn.split("-").map(Number);
  return longDate(new Date(y, m - 1, d));
};

// A fixed batch is made every 1, 2 or 4 weeks: whichever is nearest to how long it lasts.
export const cycleOf = (c: Pick<Component, "scales" | "batchServings" | "perWeek">) =>
  c.scales || !c.batchServings ? 1 : CYCLES.reduce((best, w) => (Math.abs(c.batchServings! / c.perWeek - w) < Math.abs(c.batchServings! / c.perWeek - best) ? w : best));

// A make step's amounts for this many servings.
function makeAmounts(c: Component, servings: number, frozen: number) {
  const containers = c.perContainer ? Math.ceil(servings / c.perContainer - 1e-9) : 0;
  return {
    short: [`Make ${servingsWord(servings)}`, containers > 0 && plural(containers, c.container), frozen > 0 && `freeze ${frozen}`].filter(Boolean).join(" · "),
    text: stepText(c, servings),
    amounts: c.ingredients.map((i) => lineAmount(i, servings).text),
    servings,
    containers,
  };
}

// A thaw step's amounts: what comes out of which recorded batches, so the step names them.
function thawAmounts(name: string, covers: string, from: PrepTask["from"]) {
  const servings = from.reduce((n, f) => n + f.servings, 0);
  const batches = from.map((f) => `${madeWords(f.madeOn)}${from.length > 1 ? ` (${f.servings})` : ""}`);
  return {
    short: `Take ${servingsWord(servings)} out of the freezer`,
    text: `Move ${servingsWord(servings)} of ${name} from the freezer to the fridge, to thaw for ${covers}. ${from.length > 1 ? "They're from the batches" : "It's from the batch"} you froze on ${listWords(batches)}.`,
    amounts: [] as string[],
    servings,
    containers: servings,
    from,
  };
}

// The meals a component is shown for.
function mealsOf(c: Component) {
  const eaten = c.meals.filter((m) => m.timesPerWeek > 0);
  return {
    forMeals: eaten.map(({ mealId, name, slot, timesPerWeek }) => ({ mealId, name, slot, timesPerWeek })),
    forText: forText(c),
    usedIn: usedInLine(eaten.map((m) => m.name)),
  };
}

const groupsOf = (tasks: PrepTask[]) => KINDS.map((kind) => ({ kind, title: KIND_TITLES[kind], tasks: tasks.filter((t) => t.group === kind) })).filter((g) => g.tasks.length > 0);

// The tasks of the week starting on this Sunday, before any are ticked.
export function planWeek(components: Component[], sunday: Date, freezer = freezerAt(dayString(sunday))): PrepDay[] {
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
    ...mealsOf(c),
    container: c.container,
    recipeId: c.recipe?.mealId ?? null,
    recipeName: c.recipe?.name ?? null,
    steps: c.steps,
    serve: c.serve,
    tools: c.tools,
    done: false,
  });
  const make = (day: PrepDay, c: Component, servings: number, note = "", warning = "", frozen = 0) => {
    day.tasks.push({ ...base(c, day, "make"), ...makeAmounts(c, servings, frozen), note, warning, frozen, from: [] });
  };
  const thaw = (day: PrepDay, c: Component, from: PrepTask["from"]) => {
    day.tasks.push({ ...base(c, day, "thaw"), ...thawAmounts(c.name, day.covers, from), note: "", warning: "", frozen: 0 });
  };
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
    // Keeps less than a batch lasts, and freezes: thaw what each prep day's days eat from the recorded batches,
    // oldest first; when they hold too little, make a batch, eat from it fresh and freeze the rest.
    const batches = (freezer.stock.get(c.id) ?? []).map((f) => ({ ...f }));
    for (const [i, day] of days.entries()) {
      let wanted = whole(need(c, i));
      const from: PrepTask["from"] = [];
      for (const f of batches) {
        const take = Math.min(f.left, wanted);
        if (take <= 0) continue;
        from.push({ batchId: f.batchId, madeOn: f.madeOn, servings: take });
        f.left -= take;
        wanted -= take;
      }
      if (from.length > 0) thaw(day, c, from);
      if (wanted <= 0) continue;
      const frozen = Math.max(0, batch - wanted);
      make(day, c, batch, frozen > 0 ? `Keep ${servingsWord(wanted)} in the fridge and freeze the other ${frozen} in single-serving containers.` : "", "", frozen);
      // Once that step is ticked its batch is a stored row, and the next prep day thaws from it.
      const made = freezer.made.get(`make:c${c.id}:${day.label}`);
      if (made) batches.push({ ...made });
    }
  }
  for (const day of days) {
    day.tasks.sort((a, b) => KINDS.indexOf(a.group) - KINDS.indexOf(b.group) || (a.action === b.action ? a.name.localeCompare(b.name) : a.action === "thaw" ? -1 : 1));
    day.groups = groupsOf(day.tasks);
  }
  return days;
}

// What's made ahead but has no task on these prep days, A to Z by kind: it's in no meal of a usual week, or its batch
// lasts weeks and isn't due. Each says why on its row and how a batch is made (as much as a week eats when it has
// no fixed batch, one serving when no usual meal eats it).
export function unscheduledTasks(components: Component[], days: PrepDay[]): PrepTask[] {
  const scheduled = new Set(days.flatMap((d) => d.tasks.map((t) => t.componentId)));
  return components
    .filter((c) => !scheduled.has(c.id))
    .toSorted((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.name.localeCompare(b.name))
    .map((c) => {
      const eaten = c.meals.filter((m) => m.timesPerWeek > 0);
      const servings = c.batchServings ?? (c.perWeek > 0 ? whole(c.perWeek) : 1);
      const weeks = cycleOf({ ...c, perWeek: c.perWeek || 1 });
      return {
        key: `none:c${c.id}`,
        componentId: c.id,
        name: c.name,
        short: eaten.length === 0 ? "Not in a usual week" : `Made every ${weeks} weeks · not due yet`,
        recipeId: c.recipe?.mealId ?? null,
        recipeName: c.recipe?.name ?? null,
        group: c.kind,
        action: "make" as const,
        kind: "make" as const,
        text: stepText(c, servings),
        amounts: c.ingredients.map((i) => lineAmount(i, servings).text),
        servings,
        containers: 0,
        container: c.container,
        forMeals: eaten.map(({ mealId, name, slot, timesPerWeek }) => ({ mealId, name, slot, timesPerWeek })),
        forText: eaten.length > 0 ? forText(c) : "",
        usedIn: usedInLine((eaten.length > 0 ? eaten : c.meals).map((m) => m.name)),
        note: "",
        warning: "",
        done: false,
        frozen: 0,
        from: [],
        steps: c.steps,
        serve: c.serve,
        tools: c.tools,
      };
    });
}

// The components as the picked slots alone would eat them: each meal counts only the times it's eaten at those.
function pickedComponents(components: Component[], skipped: string[]): Component[] {
  const slots = getOnlyDay().slots.filter((s) => !skipped.includes(s.name));
  const times = timesByMeal(slots);
  const slotOf = new Map(slots.flatMap((s) => s.parts.flatMap((p) => p.options.map((o) => [o.meal.id, s.name] as const))));
  return components.map((c) => {
    const meals = c.meals.map((m) => ({ ...m, slot: slotOf.get(m.mealId) ?? m.slot, timesPerWeek: times.get(m.mealId) ?? 0 }));
    return { ...c, meals, perWeek: meals.reduce((sum, m) => sum + m.timesPerWeek * m.servings, 0) };
  });
}

// A task as the picked meals need it: the same step (same key, so a tick is the whole step's), naming only those meals,
// with the amount they alone would take. A batch can't be made in part, so only what's made to order, repeated short
// batches and thaws get smaller.
function narrowTask(task: PrepTask, day: PrepDay, all: Component, picked: Component): PrepTask {
  if (picked.perWeek >= all.perWeek - 1e-9) return task;
  const shown = { ...task, ...mealsOf(picked) };
  const covers = PREP_DAYS.find((p) => DAY_NAMES[p.offset] === day.label)!.covers;
  const need = (picked.perWeek * covers) / WEEK;
  if (task.action === "thaw") {
    let wanted = whole(need);
    if (wanted >= task.servings) return shown;
    const from: PrepTask["from"] = [];
    for (const f of task.from) {
      const servings = Math.min(f.servings, wanted);
      if (servings > 0) from.push({ ...f, servings });
      wanted -= servings;
    }
    return { ...shown, ...thawAmounts(all.name, day.covers, from), allShort: task.short };
  }
  if (all.scales) {
    const servings = whole(all.keepsDays >= WEEK ? picked.perWeek : need);
    return servings >= task.servings ? shown : { ...shown, ...makeAmounts(all, servings, 0), allShort: task.short };
  }
  const batch = all.batchServings!;
  if ((batch / all.perWeek) * WEEK >= WEEK) return shown;
  const batches = Math.ceil(need / batch - 1e-9);
  if (batches * batch >= task.servings) return shown;
  return { ...shown, ...makeAmounts(all, batches * batch, 0), note: batches > 1 ? `${batches} batches.` : "", allShort: task.short };
}

// The prep days and what's unscheduled with these slots left out: what none of the picked meals eats goes. Something in
// no usual meal belongs to none, so it shows only with every meal picked.
function forMealsPicked(days: PrepDay[], unscheduled: PrepTask[], components: Component[], skipped: string[]) {
  const all = new Map(components.map((c) => [c.id, c]));
  const picked = new Map(pickedComponents(components, skipped).map((c) => [c.id, c]));
  const eaten = (t: PrepTask) => picked.get(t.componentId)!.perWeek > 0;
  return {
    days: days.map((day) => {
      const tasks = day.tasks.filter(eaten).map((t) => narrowTask(t, day, all.get(t.componentId)!, picked.get(t.componentId)!));
      return { ...day, tasks, groups: groupsOf(tasks) };
    }),
    unscheduled: unscheduled.filter(eaten).map((t) => ({ ...t, ...mealsOf(picked.get(t.componentId)!) })),
  };
}

// The next two prep days from today (today's included), with what's been ticked. skipped: the meals (slot names) to
// leave out.
export function prepWeek(now = new Date(), components: Component[] = listComponents(), skipped: string[] = []): PrepWeek {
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
  const slots = getOnlyDay().slots.map((s) => s.name);
  const unscheduled = unscheduledTasks(components, days);
  const shown = slots.some((s) => skipped.includes(s)) ? forMealsPicked(days, unscheduled, components, skipped) : { days, unscheduled };
  return { week: days[0].week, today, slots, ...shown };
}

// Ticks a task of the week starting on this Sunday, or takes the tick back. Older weeks' ticks are dropped (the
// freezer's rows stay). Ticking a make step that freezes servings records the batch; ticking a thaw takes its servings
// out of the batches it names. Taking a tick back undoes that; a batch a later thaw drew from can't be unmade.
export function setPrepDone(week: string, key: string, done: boolean): void {
  const db = getDb();
  const [y, m, d] = week.split("-").map(Number);
  const plan = planWeek(listComponents(), new Date(y, m - 1, d));
  const day = plan.find((p) => p.tasks.some((t) => t.key === key));
  const task = day?.tasks.find((t) => t.key === key);
  db.exec("BEGIN");
  try {
    if (done) {
      const added = db.prepare("INSERT OR IGNORE INTO prep_done (week, key) VALUES (?, ?)").run(week, key).changes > 0;
      if (added && task && day && task.action === "make" && task.frozen > 0)
        db.prepare("INSERT INTO freezer_batches (component_id, made_on, servings, week, key) VALUES (?, ?, ?, ?, ?)").run(task.componentId, day.date, task.frozen, week, key);
      if (added && task?.action === "thaw")
        for (const f of task.from) {
          const left = db
            .prepare("SELECT servings - COALESCE((SELECT SUM(servings) FROM freezer_draws WHERE batch_id = ?), 0) AS left FROM freezer_batches WHERE id = ?")
            .get(f.batchId, f.batchId) as { left: number } | undefined;
          if (!left || left.left < f.servings) throw new Error("The freezer doesn't hold that many servings any more.");
          db.prepare("INSERT INTO freezer_draws (week, key, batch_id, servings) VALUES (?, ?, ?, ?)").run(week, key, f.batchId, f.servings);
        }
    } else {
      const batch = db.prepare("SELECT id FROM freezer_batches WHERE week = ? AND key = ?").get(week, key) as { id: number } | undefined;
      if (batch && db.prepare("SELECT 1 FROM freezer_draws WHERE batch_id = ?").get(batch.id)) throw new Error("Some of that batch has been thawed: take back those ticks first.");
      if (batch) db.prepare("DELETE FROM freezer_batches WHERE id = ?").run(batch.id);
      db.prepare("DELETE FROM freezer_draws WHERE week = ? AND key = ?").run(week, key);
      db.prepare("DELETE FROM prep_done WHERE week = ? AND key = ?").run(week, key);
    }
    db.prepare("DELETE FROM prep_done WHERE week < ?").run(dayString(addDays(sundayOf(new Date()), -WEEK)));
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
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
