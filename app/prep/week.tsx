"use client";
import { useOptimistic, useTransition } from "react";
import type { PrepDay, PrepTask } from "../../lib/prep-week.ts";

type Tick = (week: string, key: string, done: boolean) => Promise<void>;

// The next prep day as a checklist, with what comes out of the freezer first, then what to make. The prep day after
// it waits, folded, underneath. A tick saves at once; each week starts with none.
export function PrepWeekList({ days, action }: { days: PrepDay[]; action: Tick }) {
  const [ticked, tick] = useOptimistic(new Set(days.flatMap((d) => d.tasks.filter((t) => t.done).map((t) => `${d.week}/${t.key}`))), (set, [id, done]: [string, boolean]) => {
    const next = new Set(set);
    if (done) next.add(id);
    else next.delete(id);
    return next;
  });
  const [, start] = useTransition();
  if (days.every((d) => d.tasks.length === 0)) return <p className="empty">No prep coming up: none of the meals with prep are in the base day.</p>;

  const isDone = (day: PrepDay, t: PrepTask) => ticked.has(`${day.week}/${t.key}`);
  const toggle = (day: PrepDay, t: PrepTask, on: boolean) =>
    start(async () => {
      tick([`${day.week}/${t.key}`, on]);
      await action(day.week, t.key, on);
    });
  const left = (day: PrepDay) => day.tasks.filter((t) => !isDone(day, t)).length;
  const status = (day: PrepDay) => (left(day) === 0 ? "all done" : `${left(day)} to do`);
  const [next, after] = days;

  return (
    <div className="prep-week">
      <div className="prep-day">
        <h3>
          {next.label}
          {next.when && <span className="badge proposed">{next.when.toLowerCase()}</span>}
          <span className="muted">for {next.covers}</span>
          <span className="muted prep-left">{status(next)}</span>
        </h3>
        <Tasks day={next} isDone={isDone} toggle={toggle} />
      </div>
      {after && (
        <details className="more">
          <summary>
            Then {after.label}
            {after.when && ` (${after.when.toLowerCase()})`}{" "}
            <span className="muted">
              · for {after.covers} · {status(after)}
            </span>
          </summary>
          <div className="prep-day">
            <Tasks day={after} isDone={isDone} toggle={toggle} />
          </div>
        </details>
      )}
    </div>
  );
}

// A prep day's tasks: out of the freezer (quick), then what to make.
function Tasks({ day, isDone, toggle }: { day: PrepDay; isDone: (d: PrepDay, t: PrepTask) => boolean; toggle: (d: PrepDay, t: PrepTask, on: boolean) => void }) {
  const groups = [
    { title: "Out of the freezer", tasks: day.tasks.filter((t) => t.kind === "thaw") },
    { title: "Make", tasks: day.tasks.filter((t) => t.kind === "make") },
  ].filter((g) => g.tasks.length > 0);
  return groups.map((g) => (
    <section key={g.title} aria-label={g.title}>
      <p className="muted prep-group">{g.title}</p>
      <ul className="prep-tasks">
        {g.tasks.map((t) => {
          const done = isDone(day, t);
          return (
            <li key={t.key} className={done ? "done" : undefined}>
              <label>
                <input type="checkbox" checked={done} onChange={(e) => toggle(day, t, e.target.checked)} />
                <span className="prep-what">
                  <span className="prep-name">
                    {t.name}
                    {t.kind === "thaw" && t.note && <span className="muted"> · {t.note}</span>}
                  </span>
                  {t.kind === "make" && (
                    <span className="prep-text">
                      {t.text}
                      {t.note && <span className="muted"> · {t.note}</span>}
                    </span>
                  )}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  ));
}
