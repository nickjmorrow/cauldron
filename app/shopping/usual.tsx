import type { UsualItem, UsualWeek } from "../../lib/usual-week.ts";
import { addUsualToList, setRarelyAction } from "../actions.ts";
import { AddAllButton } from "./add-all.tsx";
import { HaveBox } from "./have-box.tsx";

const shortDate = (sunday: string) => new Date(`${sunday}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

// One ingredient: the at-home tick, its amount and meals, Add (or "on the list"), and the "rarely runs out" switch.
function UsualRow({ week, item: i }: { week: string; item: UsualItem }) {
  const rarely = (i.checkEvery ?? 1) > 1;
  return (
    <li className={`usual-row${i.have ? " done" : ""}`}>
      <HaveBox week={week} ingredientId={i.ingredientId} name={i.name} have={i.have} />
      <div className="shop-text">
        <span className="shop-name">{i.name}</span>
        <span className="muted shop-detail">
          {i.amount} a week · {i.meals.map((m) => m.name).join(", ")}
          {i.nextCheck && ` · next check ${shortDate(i.nextCheck)}`}
        </span>
        <form action={setRarelyAction.bind(null, i.ingredientId, !rarely)}>
          <button className="link usual-rarely" aria-pressed={rarely} title={rarely ? "Checked every week again" : "Checked every 4 weeks instead of every week"}>
            {rarely ? "Rarely runs out ✓" : "Rarely runs out?"}
          </button>
        </form>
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
  );
}

// The usual week, folded under the list: everything the typical meals use in a week, by aisle, with the amount a
// week takes. Walking the fridge, tick what's at home; anything else goes on the list with one tap, for its meals.
export function UsualWeekSection({ usual }: { usual: UsualWeek }) {
  const items = usual.groups.flatMap((g) => g.items);
  const rarely = usual.rarely ?? [];
  if (items.length === 0 && rarely.length === 0) return null;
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
              <UsualRow key={i.ingredientId} week={usual.week} item={i} />
            ))}
          </ul>
        </section>
      ))}
      <AddAllButton week={usual.week} count={left} />
      {rarely.length > 0 && (
        <details className="fold-card usual-rarely-group">
          <summary>
            Rarely runs out <span className="muted">· {rarely.length} not due this week</span>
          </summary>
          <p className="muted">Checked every 4 weeks. Tick or add one to check it this week.</p>
          <ul className="shop-list">
            {rarely.map((i) => (
              <UsualRow key={i.ingredientId} week={usual.week} item={i} />
            ))}
          </ul>
        </details>
      )}
    </details>
  );
}
