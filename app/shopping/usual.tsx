import { STAPLE_GROUPS, type Staple } from "../../lib/staples.ts";
import type { UsualItem, UsualWeek } from "../../lib/usual-week.ts";
import {
  addStapleAction,
  addStapleToListAction,
  addUsualToList,
  removeStapleAction,
  saveStapleAction,
  setRarelyAction,
  setStapleRarelyAction,
  setStapleStatusAction,
  settleSuggestionsAction,
} from "../actions.ts";
import { AddAllButton } from "./add-all.tsx";
import { HaveBox } from "./have-box.tsx";

const shortDate = (sunday: string) => new Date(`${sunday}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

// One ingredient or staple: the at-home tick, its amount and meals (a staple: what to buy), Add (or "on the list"),
// and the "rarely runs out" switch.
function UsualRow({ week, item: i }: { week: string; item: UsualItem }) {
  const rarely = (i.checkEvery ?? 1) > 1;
  const staple = i.stapleId;
  const detail = staple !== undefined ? [i.amount || "Staple"] : [`${i.amount} a week`, i.meals.map((m) => m.name).join(", ")];
  return (
    <li className={`usual-row${i.have ? " done" : ""}`}>
      <HaveBox week={week} ingredientId={i.ingredientId} stapleId={staple} name={i.name} have={i.have} />
      <div className="shop-text">
        <span className="shop-name">{i.name}</span>
        <span className="muted shop-detail">
          {detail.join(" · ")}
          {i.nextCheck && ` · next check ${shortDate(i.nextCheck)}`}
        </span>
        <form action={staple !== undefined ? setStapleRarelyAction.bind(null, staple, !rarely) : setRarelyAction.bind(null, i.ingredientId, !rarely)}>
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
            action={
              staple !== undefined
                ? addStapleToListAction.bind(null, staple)
                : addUsualToList.bind(
                    null,
                    i.ingredientId,
                    i.name,
                    i.amount,
                    i.meals.map((m) => m.id),
                  )
            }
          >
            <button aria-label={`Add ${i.name} to the list`}>Add</button>
          </form>
        )
      )}
    </li>
  );
}

const GroupSelect = ({ value }: { value: string }) => (
  <select name="group" defaultValue={value} aria-label="Group">
    {[...new Set([...STAPLE_GROUPS, value])].map((g) => (
      <option key={g}>{g}</option>
    ))}
  </select>
);

// Suggested staples: each says why; Keep makes it his, No drops it (and it isn't suggested again).
function Suggestions({ suggested }: { suggested: Staple[] }) {
  return (
    <details className="fold-card staples-fold">
      <summary>
        Suggested staples <span className="muted">· {suggested.length} to keep or drop</span>
      </summary>
      <p className="muted">Things a well-stocked kitchen keeps that your usual meals don't cover. Nothing here counts until you keep it.</p>
      <ul className="shop-list">
        {suggested.map((s) => (
          <li key={s.id} className="usual-row proposed">
            <div className="shop-text">
              <span className="shop-name">{s.name}</span>
              <span className="badge proposed">suggested</span>
              <span className="muted shop-detail">{[s.group, s.buy, s.reason].filter(Boolean).join(" · ")}</span>
            </div>
            <form action={setStapleStatusAction.bind(null, s.id, "kept")}>
              <button aria-label={`Keep ${s.name}`}>Keep</button>
            </form>
            <form action={setStapleStatusAction.bind(null, s.id, "dropped")}>
              <button className="link" aria-label={`Drop ${s.name}`}>
                No
              </button>
            </form>
          </li>
        ))}
      </ul>
      <div className="usual-added">
        <form action={settleSuggestionsAction.bind(null, "kept")}>
          <button>Keep all {suggested.length}</button>
        </form>
        <form action={settleSuggestionsAction.bind(null, "dropped")}>
          <button className="link">Drop all</button>
        </form>
      </div>
    </details>
  );
}

// Keeping the staples list: change a staple's name, group or what to buy, remove it, or add one.
function EditStaples({ staples }: { staples: Staple[] }) {
  return (
    <details className="fold-card staples-fold">
      <summary>
        Your staples <span className="muted">· {staples.length === 0 ? "add things you always keep" : `${staples.length} kept`}</span>
      </summary>
      <p className="muted">Things you keep in the house that your usual meals don't account for. They're checked in the usual week, in their own groups.</p>
      <ul className="shop-list staple-edit">
        {staples.map((s) => (
          <li key={s.id}>
            <form action={saveStapleAction.bind(null, s.id)} className="staple-form">
              <input name="name" defaultValue={s.name} aria-label="Name" required />
              <GroupSelect value={s.group} />
              <input name="buy" defaultValue={s.buy} placeholder="What to buy" aria-label="What to buy" />
              <button>Save</button>
            </form>
            <form action={removeStapleAction.bind(null, s.id)}>
              <button className="link danger" aria-label={`Remove ${s.name}`}>
                Remove
              </button>
            </form>
          </li>
        ))}
        <li>
          <form action={addStapleAction} className="staple-form">
            <input name="name" placeholder="Add a staple (olive oil)" aria-label="New staple" required />
            <GroupSelect value="Pantry" />
            <input name="buy" placeholder="What to buy (1 bottle)" aria-label="What to buy" />
            <button className="primary">Add</button>
          </form>
        </li>
      </ul>
    </details>
  );
}

// The usual week, folded under the list: everything the typical meals use in a week, by aisle, with the amount a
// week takes. Walking the fridge, tick what's at home; anything else goes on the list with one tap, for its meals.
export function UsualWeekSection({ usual, staples }: { usual: UsualWeek; staples: Staple[] }) {
  const items = usual.groups.flatMap((g) => g.items);
  const rarely = usual.rarely ?? [];
  const suggested = usual.suggested ?? [];
  const left = items.filter((i) => !i.have && !i.onList).length;
  return (
    <details className="fold-card usual-week">
      <summary>
        Usual week <span className="muted">· {left === 0 ? "all checked" : `${left} to check`}</span>
      </summary>
      <p className="muted">What your usual meals use in a week, from how often you eat each one (set on the Day page). Tick what you have; add the rest.</p>
      <AddAllButton week={usual.week} count={left} />
      {usual.groups.map((g) => (
        <section key={g.title} className="shop-group">
          <h2>
            {g.title}
            {g.holds && <span className="shop-holds">{g.holds}</span>}
          </h2>
          <ul className="shop-list">
            {g.items.map((i) => (
              <UsualRow key={i.stapleId ? `s${i.stapleId}` : i.ingredientId} week={usual.week} item={i} />
            ))}
          </ul>
        </section>
      ))}
      {rarely.length > 0 && (
        <details className="fold-card usual-rarely-group">
          <summary>
            Rarely runs out <span className="muted">· {rarely.length} not due this week</span>
          </summary>
          <p className="muted">Checked every 4 weeks. Tick or add one to check it this week.</p>
          <ul className="shop-list">
            {rarely.map((i) => (
              <UsualRow key={i.stapleId ? `s${i.stapleId}` : i.ingredientId} week={usual.week} item={i} />
            ))}
          </ul>
        </details>
      )}
      {suggested.length > 0 && <Suggestions suggested={suggested} />}
      <EditStaples staples={staples.filter((st) => st.status === "kept")} />
    </details>
  );
}
