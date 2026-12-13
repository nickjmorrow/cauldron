import Link from "next/link";
import type { PrepGuide } from "../../lib/prep-guide.ts";
import type { ToolRef } from "../../lib/equipment.ts";

// The prep guide under the week's checklist: every option of the day with what's made ahead for it (and how much goes
// in) or how long it takes made on the day; how each thing made ahead is made, with its prep day, keeping and tools;
// and the kitchen tools, the ones not owned marked.
export function PrepGuideView({ guide }: { guide: PrepGuide }) {
  const meals = guide.slots.reduce((n, s) => n + s.meals.length, 0);
  return (
    <>
      <details className="more">
        <summary>
          Every meal in your day ({meals}){guide.missing.length > 0 && ` · ${guide.missing.length} with no prep written`}
        </summary>
        <p className="lede">
          Each option of your day as the usual week eats it (each one in turn, unless the Day page sets how often). What's made ahead and how much goes into one serving, or how
          long it takes when it's made on the day.
        </p>
        {guide.slots.map((slot) => (
          <section key={slot.name} aria-label={slot.name}>
            <h2 className="prep-group">{slot.name}</h2>
            <ul className="prep-tasks guide-meals">
              {slot.meals.map((m) => (
                <li key={`${slot.name}-${m.mealId}`}>
                  <span className="prep-what">
                    <span className="prep-name">
                      <Link href={`/meals/${m.mealId}`}>{m.name}</Link>
                      <span className="muted prep-short">
                        {m.part && `${m.part} · `}
                        {m.timesPerWeek}× a week
                      </span>
                    </span>
                    {m.ahead.map((a) => (
                      <span key={a.componentId} className="prep-text">
                        Made ahead: {a.name}, {a.portion}
                        {a.serve && `. ${a.serve}`}
                      </span>
                    ))}
                    {m.fresh && (
                      <span className="prep-text">
                        {m.ahead.length ? "On the day" : "Nothing to prep: made fresh"}, {m.fresh.minutes} min{m.fresh.note && `. ${m.fresh.note}`}
                      </span>
                    )}
                    {m.status === "missing" && <span className="prep-text bad">No prep and no on-the-day time written yet.</span>}
                    <Tools tools={m.tools} />
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </details>

      <details className="more">
        <summary>How each thing is made ({guide.components.length})</summary>
        <ul className="prep-tasks guide-meals">
          {guide.components.map((c) => (
            <li key={c.id}>
              <span className="prep-what">
                <span className="prep-name">
                  {c.name}
                  <span className="tag">{c.kindTitle}</span>
                </span>
                <span className="prep-short muted">{c.when}</span>
                <span className="prep-text">
                  {c.batch}. {c.store}.
                </span>
                {c.steps.length > 0 && (
                  <ol className="prep-amounts">
                    {c.steps.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ol>
                )}
                {c.serve && <span className="prep-text">On the day: {c.serve}</span>}
                {c.meals.length > 0 && <span className="prep-for-meals muted">Per serving: {c.meals.map((m) => `${m.name} ${m.portion}`).join(" · ")}</span>}
                {c.recipeId !== null && <Link href={`/meals/${c.recipeId}`}>{c.recipeName} recipe ›</Link>}
                <Tools tools={c.tools} />
              </span>
            </li>
          ))}
        </ul>
      </details>

      <details className="more">
        <summary>
          Kitchen tools ({guide.tools.length}){guide.notOwned.length > 0 && ` · ${guide.notOwned.length} you don't have yet`}
        </summary>
        {guide.tools.length === 0 ? (
          <p className="empty">No tools listed yet.</p>
        ) : (
          <ul className="prep-tasks guide-meals">
            {guide.tools.map((t) => (
              <li key={t.id}>
                <span className="prep-what">
                  <span className="prep-name">
                    {t.name}
                    {!t.owned && <span className="tag tag-warning">Not owned</span>}
                  </span>
                  {t.product && <span className="prep-short muted">{t.product}</span>}
                  {t.note && <span className="prep-text">{t.note}</span>}
                  <span className="prep-for-meals muted">{t.usedBy.length ? `For ${t.usedBy.join(", ")}` : "Nothing in your day uses it"}</span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </details>
    </>
  );
}

function Tools({ tools }: { tools: ToolRef[] }) {
  if (tools.length === 0) return null;
  return (
    <span className="guide-tools">
      {tools.map((t) => (
        <span key={t.id} className={t.owned ? "tag" : "tag tag-warning"}>
          {t.name}
          {!t.owned && " (not owned)"}
        </span>
      ))}
    </span>
  );
}
