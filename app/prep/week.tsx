"use client";
import { useOptimistic, useTransition } from "react";
import Link from "next/link";
import { toggleMeal } from "../../lib/prep-filter.ts";
import type { PrepRow, PrepWeek } from "../../lib/prep-week.ts";
import { PrepStepDetail } from "./detail.tsx";

type Tick = (week: string, keys: string[], done: boolean) => Promise<string | void>;
type Skip = (skipped: string[]) => Promise<void>;

// The meals to prep for, as toggles (all on until turned off, remembered by this browser), over one list: each thing
// made ahead once, with how much to have prepped at a time (lib/prep-week.ts, standing). The server leaves the meals
// turned off out of what it sends. Tasks are grouped by kind (meats, vegetables, starches, sauces), each a short row
// that opens its recipe. A tick saves at once and clears when the next half-week starts.
export function PrepList({ week, skipped, action, skip }: { week: PrepWeek; skipped: string[]; action: Tick; skip: Skip }) {
  const { slots, standing } = week;
  const rows = standing.groups.flatMap((g) => g.tasks);
  const [off, setOff] = useOptimistic(skipped);
  const [ticked, tick] = useOptimistic(new Set(rows.filter((t) => t.done).map((t) => t.componentId)), (set, [id, done]: [number, boolean]) => {
    const next = new Set(set);
    if (done) next.add(id);
    else next.delete(id);
    return next;
  });
  const [, start] = useTransition();

  const toggle = (t: PrepRow, on: boolean) =>
    start(async () => {
      tick([t.componentId, on]);
      // A refused tick (a batch already partly thawed can't be unmade) says why; the box goes back on reload.
      const refused = await action(standing.week, t.keys, on);
      if (refused) window.alert(refused);
    });
  const pick = (meal: string) =>
    start(async () => {
      const next = toggleMeal(off, meal);
      setOff(next);
      await skip(next);
    });
  const left = rows.filter((t) => t.keys.length > 0 && !ticked.has(t.componentId)).length;
  const noMeals = slots.length > 0 && slots.every((s) => off.includes(s));
  const nothing = noMeals
    ? "No meals picked: turn one on above."
    : off.length > 0
      ? "Nothing to prep for these meals."
      : "Nothing to prep: nothing made ahead is in a meal you eat in a usual week.";

  return (
    <div className="prep-week">
      <div className="prep-filters" role="group" aria-label="Meals to prep for">
        {slots.map((s) => (
          <button key={s} type="button" className="prep-filter" aria-pressed={!off.includes(s)} onClick={() => pick(s)}>
            {s}
          </button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="empty">{nothing}</p>
      ) : (
        <>
          <p className="prep-for">{left === 0 ? "All done for this half week" : `${left} to do`}</p>
          {standing.groups.map((g) => (
            <section key={g.kind} aria-label={g.title}>
              <h2 className="prep-group">{g.title}</h2>
              <ul className="prep-tasks">
                {g.tasks.map((t) => {
                  const done = ticked.has(t.componentId);
                  return (
                    <li key={t.componentId} className={done ? "done" : undefined}>
                      {t.keys.length > 0 && (
                        <label className="prep-box">
                          <input type="checkbox" className="box" checked={done} onChange={(e) => toggle(t, e.target.checked)} aria-label={`${t.name}: ${t.short}`} />
                        </label>
                      )}
                      <span className={t.keys.length > 0 ? "prep-what" : "prep-what prep-boxless"}>
                        <Row
                          task={t}
                          href={t.recipeId === null ? null : `/meals/${t.recipeId}${t.keys.length > 0 ? `?${new URLSearchParams({ week: standing.week, step: t.key })}` : ""}`}
                        />
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </>
      )}
      {standing.other.length > 0 && (
        <details className="more">
          <summary>Not in a usual week ({standing.other.length})</summary>
          <ul className="prep-tasks">
            {standing.other.map((t) => (
              <li key={t.key}>
                <span className="prep-what prep-boxless">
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
function Row({ task: t, href }: { task: PrepRow; href: string | null }) {
  const what = (
    <>
      <span className="prep-name">
        {t.name}
        {t.action === "thaw" && <span className="tag">from the freezer</span>}
      </span>
      <span className="prep-short muted">{t.short}</span>
      {t.batchLine && <span className="prep-for-meals muted">{t.batchLine}</span>}
      {t.tickLine && <span className="prep-for-meals muted">{t.tickLine}</span>}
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
