"use client";
import { useOptimistic, useTransition } from "react";
import Link from "next/link";
import { toggleMeal } from "../../lib/prep-filter.ts";
import type { OnTheDayMeal, PrepRow, PrepWeek } from "../../lib/prep-week.ts";
import { PrepStepDetail } from "./detail.tsx";

type Skip = (skipped: string[]) => Promise<void>;

// The meals to prep for, as toggles (all on until turned off, remembered by this browser), over one list: each thing
// made ahead once, with how much to have prepped at a time (lib/prep-week.ts, standing), then the meals that are cooked
// on the day. The server leaves the meals turned off out of what it sends. Tasks are grouped by kind (meats,
// vegetables, starches, sauces, then what's kept on hand), each a short row that opens its recipe. Nothing is ticked.
export function PrepList({ week, skipped, skip }: { week: PrepWeek; skipped: string[]; skip: Skip }) {
  const { slots, standing } = week;
  const rows = standing.groups.flatMap((g) => g.tasks);
  const [off, setOff] = useOptimistic(skipped);
  const [, start] = useTransition();
  const pick = (meal: string) =>
    start(async () => {
      const next = toggleMeal(off, meal);
      setOff(next);
      await skip(next);
    });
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
      {rows.length === 0 && <p className="empty">{nothing}</p>}
      {standing.groups.map((g) => (
        <section key={g.kind} aria-label={g.title}>
          <h2 className="prep-group">{g.title}</h2>
          <ul className="prep-tasks">
            {g.tasks.map((t) => (
              <li key={t.componentId}>
                <span className="prep-what">
                  <Row
                    task={t}
                    href={t.recipeId === null ? null : `/meals/${t.recipeId}${t.keys.length > 0 ? `?${new URLSearchParams({ week: standing.week, step: t.key })}` : ""}`}
                  />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {standing.onTheDay.length > 0 && (
        <section aria-label="Cooked on the day">
          <h2 className="prep-group">Cooked on the day</h2>
          <ul className="prep-tasks">
            {standing.onTheDay.map((m) => (
              <li key={m.mealId}>
                <span className="prep-what">
                  <OnTheDay meal={m} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {standing.other.length > 0 && (
        <details className="more">
          <summary>Not in a usual week ({standing.other.length})</summary>
          <ul className="prep-tasks">
            {standing.other.map((t) => (
              <li key={t.key}>
                <span className="prep-what">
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

const minutesWords = (n: number) => (n < 90 ? `${n} min` : `about ${Math.round(n / 30) / 2} hours`);

// A meal with nothing made ahead: how long it takes, and the recipe (or the meal's note) that says how.
function OnTheDay({ meal }: { meal: OnTheDayMeal }) {
  const what = (
    <>
      <span className="prep-name">{meal.name}</span>
      <span className="prep-short muted">
        {meal.slot} · {minutesWords(meal.minutes)}
      </span>
    </>
  );
  if (meal.recipeId !== null)
    return (
      <Link className="prep-open" href={`/meals/${meal.recipeId}`}>
        {what}
        <span className="prep-recipe">Recipe ›</span>
      </Link>
    );
  return (
    <>
      {what}
      <span className="prep-text">{meal.note}</span>
    </>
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
