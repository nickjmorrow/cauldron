"use client";
import { useOptimistic, useTransition } from "react";
import type { PrepDay } from "../../lib/prep-week.ts";

// This week's prep as a checklist, a list per prep day. A tick saves at once; a new week starts with none.
export function PrepWeekList({ week, today, days, action }: { week: string; today: string; days: PrepDay[]; action: (week: string, key: string, done: boolean) => Promise<void> }) {
  const [ticked, tick] = useOptimistic(new Set(days.flatMap((d) => d.tasks.filter((t) => t.done).map((t) => t.key))), (set, [key, done]: [string, boolean]) => {
    const next = new Set(set);
    if (done) next.add(key);
    else next.delete(key);
    return next;
  });
  const [, start] = useTransition();
  if (days.every((d) => d.tasks.length === 0)) return <p className="empty">No prep this week: none of the meals with prep are in the base day.</p>;

  return (
    <div className="prep-week">
      {days.map((day) => {
        const left = day.tasks.filter((t) => !ticked.has(t.key)).length;
        return (
          <div key={day.date} className="prep-day">
            <h3>
              {day.label} <span className="muted">· for {day.covers}</span>
              {day.date === today && <span className="badge proposed">today</span>}
              <span className="muted prep-left">{left === 0 ? "all done" : `${left} to do`}</span>
            </h3>
            <ul className="prep-tasks">
              {day.tasks.map((t) => {
                const done = ticked.has(t.key);
                return (
                  <li key={t.key} className={done ? "done" : undefined}>
                    <label>
                      <input
                        type="checkbox"
                        checked={done}
                        onChange={(e) => {
                          const on = e.target.checked;
                          start(async () => {
                            tick([t.key, on]);
                            await action(week, t.key, on);
                          });
                        }}
                      />
                      <span className="prep-what">
                        <span className="prep-name">
                          {t.kind === "thaw" && <span className="muted">Thaw · </span>}
                          {t.name}
                        </span>
                        <span className="prep-text">
                          {t.text}
                          {t.note && <span className="muted"> · {t.note}</span>}
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
