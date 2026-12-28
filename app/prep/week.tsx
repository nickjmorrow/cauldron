"use client";
import { useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { activeDay, toggleMeal, type PrepChoice } from "../../lib/prep-filter.ts";
import type { PrepDay, PrepTask, PrepWeek } from "../../lib/prep-week.ts";
import { PrepStepDetail } from "./detail.tsx";

type Tick = (week: string, key: string, done: boolean) => Promise<string | void>;
type Skip = (skipped: string[]) => Promise<void>;

// The meals to prep for, as toggles (all on until turned off, remembered by this browser), over one list for one prep
// day: the next one, with a small switch to the other. The server leaves the meals turned off out of the week it sends
// (lib/prep-week.ts). Tasks are a checklist grouped by kind (meats, vegetables, starches, sauces), each a short row
// that opens its recipe. A tick saves at once; each week starts with none. What's made ahead but not due folds under
// the list.
export function PrepWeekList({ week, skipped, action, skip }: { week: PrepWeek; skipped: string[]; action: Tick; skip: Skip }) {
  const { days, slots, unscheduled } = week;
  const [choice, setChoice] = useState<PrepChoice | null>(null);
  const [off, setOff] = useOptimistic(skipped);
  const [ticked, tick] = useOptimistic(new Set(days.flatMap((d) => d.tasks.filter((t) => t.done).map((t) => `${d.week}/${t.key}`))), (set, [id, done]: [string, boolean]) => {
    const next = new Set(set);
    if (done) next.add(id);
    else next.delete(id);
    return next;
  });
  const [, start] = useTransition();

  const isDone = (day: PrepDay, t: PrepTask) => ticked.has(`${day.week}/${t.key}`);
  const toggle = (day: PrepDay, t: PrepTask, on: boolean) =>
    start(async () => {
      tick([`${day.week}/${t.key}`, on]);
      // A refused tick (a batch already partly thawed can't be unmade) says why; the box goes back on reload.
      const refused = await action(day.week, t.key, on);
      if (refused) window.alert(refused);
    });
  const pick = (meal: string) =>
    start(async () => {
      const next = toggleMeal(off, meal);
      setOff(next);
      await skip(next);
    });
  const day = activeDay(week, choice);
  if (!day) return null;
  const left = day.tasks.filter((t) => !isDone(day, t)).length;
  const noMeals = slots.length > 0 && slots.every((s) => off.includes(s));
  const nothing = noMeals
    ? "No meals picked: turn one on above."
    : off.length > 0
      ? "Nothing to prep for these meals."
      : "No prep coming up: nothing made ahead is in a meal you eat in a usual week.";

  return (
    <div className="prep-week">
      <div className="prep-filters" role="group" aria-label="Meals to prep for">
        {slots.map((s) => (
          <button key={s} type="button" className="prep-filter" aria-pressed={!off.includes(s)} onClick={() => pick(s)}>
            {s}
          </button>
        ))}
      </div>
      <div className="prep-day">
        <div className="prep-day-head">
          <h3>
            {day.label}
            {day.when && <span className="tag tag-warning">{day.when}</span>}
          </h3>
          <div className="prep-cooks" role="group" aria-label="Which prep day">
            {days.map((d) => (
              <button key={d.date} type="button" aria-pressed={d.date === day.date} onClick={() => setChoice({ date: d.date, on: week.today })}>
                {d.label.slice(0, 3)}
              </button>
            ))}
          </div>
        </div>
        {day.tasks.length === 0 ? (
          <p className="empty">{nothing}</p>
        ) : (
          <>
            <p className="prep-for">
              For {day.covers} · {left === 0 ? "all done" : `${left} to do`}
            </p>
            <Tasks day={day} isDone={isDone} toggle={toggle} />
          </>
        )}
      </div>
      {unscheduled.length > 0 && (
        <details className="more">
          <summary>Not scheduled ({unscheduled.length})</summary>
          <p className="prep-for">Made ahead, but nothing to do on these prep days.</p>
          <ul className="prep-tasks">
            {unscheduled.map((t) => (
              <li key={t.key}>
                <span className="prep-what prep-unscheduled">
                  <Row task={t} href={t.recipeId !== null ? `/meals/${t.recipeId}` : null} />
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

// A row's words: the name, what to do and how much, the meals it's used in; a link to the recipe that says how it's
// made, or with no recipe the step's own words with the rest folded under.
function Row({ task: t, href }: { task: PrepTask; href: string | null }) {
  const what = (
    <>
      <span className="prep-name">
        {t.name}
        {t.action === "thaw" && <span className="tag">from the freezer</span>}
      </span>
      <span className="prep-short muted">{t.short}</span>
      {t.allShort && <span className="prep-for-meals muted">All meals: {t.allShort}</span>}
      {t.usedIn && <span className="prep-for-meals muted">For {t.usedIn}</span>}
    </>
  );
  return (
    <>
      {href !== null ? (
        <Link className="prep-open" href={href}>
          {what}
          <span className="prep-recipe">How: {t.recipeName} recipe ›</span>
        </Link>
      ) : (
        <>
          {what}
          <span className="prep-text">{t.text}</span>
          <details className="prep-more">
            <summary>More</summary>
            <PrepStepDetail task={{ ...t, text: "" }} />
          </details>
        </>
      )}
      {t.warning && <span className="prep-text bad">{t.warning}</span>}
    </>
  );
}

// A prep day's tasks by kind; in each, what comes out of the freezer before what's made. Each row is short: the box
// (it only ticks), the name and what to do and how much. The row opens the recipe that says how it's made, with the
// step in full above it; with no recipe, the step's own words are the how-to and the rest folds under it.
function Tasks({ day, isDone, toggle }: { day: PrepDay; isDone: (d: PrepDay, t: PrepTask) => boolean; toggle: (d: PrepDay, t: PrepTask, on: boolean) => void }) {
  return day.groups.map((g) => (
    <section key={g.kind} aria-label={g.title}>
      <h2 className="prep-group">{g.title}</h2>
      <ul className="prep-tasks">
        {g.tasks.map((t) => {
          const done = isDone(day, t);
          return (
            <li key={t.key} className={done ? "done" : undefined}>
              <label className="prep-box">
                <input type="checkbox" className="box" checked={done} onChange={(e) => toggle(day, t, e.target.checked)} aria-label={`${t.name}: ${t.short}`} />
              </label>
              <span className="prep-what">
                <Row task={t} href={t.recipeId !== null ? `/meals/${t.recipeId}?${new URLSearchParams({ week: day.week, step: t.key })}` : null} />
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  ));
}
