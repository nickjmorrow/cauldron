import type { UsualWeek } from "../../lib/usual-week.ts";
import { addUsualToList } from "../actions.ts";
import { HaveBox } from "./have-box.tsx";

// The usual week, folded under the list: everything the typical meals use in a week, by aisle, with the amount a
// week takes. Walking the fridge, tick what's at home; anything else goes on the list with one tap, for its meals.
export function UsualWeekSection({ usual }: { usual: UsualWeek }) {
  const items = usual.groups.flatMap((g) => g.items);
  if (items.length === 0) return null;
  const left = items.filter((i) => !i.have && !i.onList).length;
  return (
    <details className="fold-card usual-week">
      <summary>
        Usual week <span className="muted">· {left === 0 ? "all checked" : `${left} to check`}</span>
      </summary>
      <p className="muted">What your usual meals use in a week, from how often you eat each one (set on the Day page). Tick what you have; add the rest.</p>
      {usual.groups.map((g) => (
        <section key={g.title} className="shop-group">
          <h2>
            {g.title}
            {g.holds && <span className="shop-holds">{g.holds}</span>}
          </h2>
          <ul className="shop-list">
            {g.items.map((i) => (
              <li key={i.ingredientId} className={`usual-row${i.have ? " done" : ""}`}>
                <HaveBox week={usual.week} ingredientId={i.ingredientId} name={i.name} have={i.have} />
                <div className="shop-text">
                  <span className="shop-name">{i.name}</span>
                  <span className="muted shop-detail">
                    {i.amount} a week · {i.meals.map((m) => m.name).join(", ")}
                  </span>
                </div>
                {i.onList ? (
                  <span className="tag">on the list</span>
                ) : (
                  !i.have && (
                    <form
                      action={addUsualToList.bind(
                        null,
                        i.ingredientId,
                        i.name,
                        i.amount,
                        i.meals.map((m) => m.id),
                      )}
                    >
                      <button aria-label={`Add ${i.name} to the list`}>Add</button>
                    </form>
                  )
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </details>
  );
}
