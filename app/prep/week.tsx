"use client";
import { useOptimistic, useState, useTransition } from "react";
import Link from "next/link";
import { activeFilter, dayTitle, prepSections, type PrepChoice } from "../../lib/prep-filter.ts";
import type { PrepDay, PrepTask, PrepWeek } from "../../lib/prep-week.ts";
import { PrepStepDetail } from "./detail.tsx";

type Tick = (week: string, key: string, done: boolean) => Promise<string | void>;

// Everything that's prepped, as one list under a filter (lib/prep-filter.ts). It opens on the next prep day, picked
// for you and shown as the filter that's on; the other prep day is one click away, and "Show all prep" clears the
// filter: every prep day's tasks, then what's made ahead but not due. A picked filter lasts until the page is left.
// Tasks are a checklist grouped by kind (meats, vegetables, starches, sauces), each a short row that opens its
// recipe. A tick saves at once; each week starts with none.
export function PrepWeekList({ week, action }: { week: PrepWeek; action: Tick }) {
  const { days } = week;
  const [choice, setChoice] = useState<PrepChoice | null>(null);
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
  const filter = activeFilter(week, choice);
  const choose = (date: string | null) => setChoice({ filter: date, on: week.today });
  const sections = prepSections(week, filter);

  return (
    <div className="prep-week">
      <div className="prep-filters" role="group" aria-label="Which prep to show">
        {days.map((d) => (
          <button key={d.date} type="button" className="prep-filter" aria-pressed={filter === d.date} onClick={() => choose(filter === d.date ? null : d.date)}>
            {dayTitle(d)}
          </button>
        ))}
        {filter === null ? (
          <span className="muted prep-filter-note">Showing all prep</span>
        ) : (
          <button type="button" className="link" onClick={() => choose(null)}>
            Show all prep
          </button>
        )}
      </div>
      {sections.map(({ title, day, tasks }) =>
        day ? (
          <div key={day.date} className="prep-day">
            <h3>
              {day.label}
              {day.when && <span className="tag tag-warning">{day.when}</span>}
            </h3>
            <p className="prep-for">
              For {day.covers} · {status(day)}
            </p>
            <Tasks day={day} isDone={isDone} toggle={toggle} />
          </div>
        ) : (
          <div key={title} className="prep-day">
            <h3>{title}</h3>
            <p className="prep-for">Made ahead, but nothing to do on these prep days.</p>
            <ul className="prep-tasks">
              {tasks.map((t) => (
                <li key={t.key}>
                  <span className="prep-what prep-unscheduled">
                    <Row task={t} href={t.recipeId !== null ? `/meals/${t.recipeId}` : null} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ),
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
