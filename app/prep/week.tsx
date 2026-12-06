"use client";
import { useOptimistic, useTransition } from "react";
import type { PrepDay, PrepTask } from "../../lib/prep-week.ts";

type Tick = (week: string, key: string, done: boolean) => Promise<string | void>;

// The next prep day as a checklist, grouped by kind (meats, vegetables, starches, sauces), each task saying what to
// do with amounts and which meals it's for. The prep day after it waits, folded, underneath. A tick saves at once;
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

// A prep day's tasks by kind; in each, what comes out of the freezer before what's made.
function Tasks({ day, isDone, toggle }: { day: PrepDay; isDone: (d: PrepDay, t: PrepTask) => boolean; toggle: (d: PrepDay, t: PrepTask, on: boolean) => void }) {
  return day.groups.map((g) => (
    <section key={g.kind} aria-label={g.title}>
      <h2 className="prep-group">{g.title}</h2>
      <ul className="prep-tasks">
        {g.tasks.map((t) => {
          const done = isDone(day, t);
          return (
            <li key={t.key} className={done ? "done" : undefined}>
              <label>
                <input type="checkbox" className="box" checked={done} onChange={(e) => toggle(day, t, e.target.checked)} />
                <span className="prep-what">
                  <span className="prep-name">
                    {t.name}
                    {t.action === "thaw" && <span className="tag">from the freezer</span>}
                    {t.containers > 0 && t.action === "make" && (
                      <span className="muted">
                        {" "}
                        · {t.containers} {t.container}
                        {t.containers === 1 ? "" : "s"}
                      </span>
                    )}
                  </span>
                  <span className="prep-text">{t.text}</span>
                  {t.note && <span className="prep-text">{t.note}</span>}
                  {t.warning && <span className="prep-text bad">{t.warning}</span>}
                  <span className="prep-for-meals muted">{t.forText}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  ));
}
