"use client";
import { useOptimistic, useTransition } from "react";
import Link from "next/link";
import type { PrepDay, PrepTask } from "../../lib/prep-week.ts";
import { PrepStepDetail } from "./detail.tsx";

type Tick = (week: string, key: string, done: boolean) => Promise<string | void>;

// The next prep day as a checklist, grouped by kind (meats, vegetables, starches, sauces), each task a short row that
// opens its recipe. The prep day after it waits, folded, underneath. A tick saves at once;
// each week starts with none.
export function PrepWeekList({ days, action }: { days: PrepDay[]; action: Tick }) {
  const [ticked, tick] = useOptimistic(new Set(days.flatMap((d) => d.tasks.filter((t) => t.done).map((t) => `${d.week}/${t.key}`))), (set, [id, done]: [string, boolean]) => {
    const next = new Set(set);
    if (done) next.add(id);
    else next.delete(id);
    return next;
  });
  const [, start] = useTransition();
  if (days.every((d) => d.tasks.length === 0)) return <p className="empty">No prep coming up: nothing made ahead is in a meal you eat in a usual week.</p>;

  const isDone = (day: PrepDay, t: PrepTask) => ticked.has(`${day.week}/${t.key}`);
  const toggle = (day: PrepDay, t: PrepTask, on: boolean) =>
    start(async () => {
      tick([`${day.week}/${t.key}`, on]);
      // A refused tick (a batch already partly thawed can't be unmade) says why; the box goes back on reload.
      const refused = await action(day.week, t.key, on);
      if (refused) window.alert(refused);
    });
  const left = (day: PrepDay) => day.tasks.filter((t) => !isDone(day, t)).length;
  const status = (day: PrepDay) => (left(day) === 0 ? "all done" : `${left(day)} to do`);
  const [next, after] = days;

  return (
    <div className="prep-week">
      <div className="prep-day">
        <h3>
          {next.label}
          {next.when && <span className="tag tag-warning">{next.when}</span>}
        </h3>
        <p className="prep-for">
          For {next.covers} · {status(next)}
        </p>
        <Tasks day={next} isDone={isDone} toggle={toggle} />
      </div>
      {after && (
        <details className="fold-card">
          <summary>
            Then {after.label}
            {after.when && ` (${after.when.toLowerCase()})`} · For {after.covers} · {status(after)}
          </summary>
          <div className="prep-day">
            <Tasks day={after} isDone={isDone} toggle={toggle} />
          </div>
        </details>
      )}
    </div>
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
          const what = (
            <>
              <span className="prep-name">
                {t.name}
                {t.action === "thaw" && <span className="tag">from the freezer</span>}
              </span>
              <span className="prep-short muted">{t.short}</span>
              {t.usedIn && <span className="prep-for-meals muted">For {t.usedIn}</span>}
            </>
          );
          return (
            <li key={t.key} className={done ? "done" : undefined}>
              <label className="prep-box">
                <input type="checkbox" className="box" checked={done} onChange={(e) => toggle(day, t, e.target.checked)} aria-label={`${t.name}: ${t.short}`} />
              </label>
              <span className="prep-what">
                {t.recipeId !== null ? (
                  <Link className="prep-open" href={`/meals/${t.recipeId}?${new URLSearchParams({ week: day.week, step: t.key })}`}>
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
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  ));
}
