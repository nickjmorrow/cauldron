// What the Prep tab shows. It is one list of everything that's prepped: the tasks of the coming prep days, then what
// is made ahead but not due on either. A filter narrows it to one prep day, and the tab opens with the filter the
// current day suggests (the next prep day, today's included). Clearing it shows the whole list. No database here, so
// the web page's client code can use it; the apps mirror it (apple/Planner/Planner.swift, PrepWeek).
import type { PrepDay, PrepTask, PrepWeek } from "./prep-week.ts";

type Week = Pick<PrepWeek, "today" | "days" | "unscheduled">;
// The date of the prep day shown alone, or null for everything.
export type PrepFilter = string | null;
// A filter picked by hand, and the day it was picked on.
export type PrepChoice = { filter: PrepFilter; on: string };
// day: the prep day the tasks are ticked under; null for what isn't scheduled, which can't be ticked.
export type PrepSection = { title: string; day: PrepDay | null; tasks: PrepTask[] };

export const NOT_SCHEDULED = "Not scheduled";

// The filter the current day suggests: the next prep day.
export const suggestedFilter = (week: Week): PrepFilter => week.days[0]?.date ?? null;

// The filter in force: the one picked by hand, until the day changes or its prep day has passed; else the suggested one.
export function activeFilter(week: Week, choice: PrepChoice | null): PrepFilter {
  if (!choice || choice.on !== week.today) return suggestedFilter(week);
  if (choice.filter !== null && !week.days.some((d) => d.date === choice.filter)) return suggestedFilter(week);
  return choice.filter;
}

// "Sunday · Today", "Wednesday": a prep day's name on its filter and over its tasks.
export const dayTitle = (day: Pick<PrepDay, "label" | "when">) => (day.when ? `${day.label} · ${day.when}` : day.label);

// The list under a filter: one prep day's tasks, or every prep day's and then what isn't scheduled.
export function prepSections(week: Week, filter: PrepFilter): PrepSection[] {
  const days = week.days.filter((d) => filter === null || d.date === filter).map((day) => ({ title: dayTitle(day), day, tasks: day.tasks }));
  if (filter !== null || week.unscheduled.length === 0) return days;
  return [...days, { title: NOT_SCHEDULED, day: null, tasks: week.unscheduled }];
}
