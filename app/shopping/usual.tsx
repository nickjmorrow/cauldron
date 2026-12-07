import { STAPLE_GROUPS, type Staple } from "../../lib/staples.ts";
import type { UsualItem, UsualWeek } from "../../lib/usual-week.ts";
import {
  addStapleAction,
  addStapleToListAction,
  addUsualToList,
  removeStapleAction,
  saveStapleAction,
  setHaveAction,
  setStapleHaveAction,
  setStapleStatusAction,
  settleSuggestionsAction,
} from "../actions.ts";
import { CheckBar } from "./check-bar.tsx";
import { RarelyToggle } from "./rarely.tsx";

const shortDate = (sunday: string) => new Date(`${sunday}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" });

// One open row of the weekly check: its name and a week's amount (a staple: what to buy) and meals, then the two
// answers, Have (at home: ticked) and Need (on the list for its meals), then the quiet "Rarely runs out" switch.
// Answering moves it into "Checked this week".
function OpenRow({ week, item: i }: { week: string; item: UsualItem }) {
  const rarely = (i.checkEvery ?? 1) > 1;
  const staple = i.stapleId;
  const detail = staple !== undefined ? [i.amount || "Staple"] : [`${i.amount} a week`, i.meals.map((m) => m.name).join(", ")];
  const need =
    staple !== undefined
      ? addStapleToListAction.bind(null, staple)
      : addUsualToList.bind(
          null,
          i.ingredientId,
          i.name,
          i.amount,
          i.meals.map((m) => m.id),
        );
  return (
    <li className="usual-row">
      <div className="shop-text">
        <span className="shop-name">{i.name}</span>
        <span className="muted shop-detail">
          {detail.join(" · ")}
          {i.nextCheck && ` · next check ${shortDate(i.nextCheck)}`}
        </span>
      </div>
      <form action={staple !== undefined ? setStapleHaveAction.bind(null, week, staple, true) : setHaveAction.bind(null, week, i.ingredientId, true)}>
        <button aria-label={`Have ${i.name}: it's at home`}>Have</button>
      </form>
      <form action={need}>
        <button aria-label={`Need ${i.name}: put it on the list`}>Need</button>
      </form>
      <RarelyToggle target={staple !== undefined ? { stapleId: staple } : { ingredientId: i.ingredientId }} name={i.name} on={rarely} />
    </li>
  );
}

// An answered row, one line: at home (with the way to take that back) or on the list.
function CheckedRow({ week, item: i }: { week: string; item: UsualItem }) {
  const staple = i.stapleId;
  return (
    <li className="usual-row checked">
      <span className="done-mark" aria-hidden="true">
        ✓
      </span>
      <span className="shop-name">{i.name}</span>
      <span className="muted">{i.onList ? "on the list" : "at home"}</span>
      {i.have && !i.onList && (
        <form action={staple !== undefined ? setStapleHaveAction.bind(null, week, staple, false) : setHaveAction.bind(null, week, i.ingredientId, false)}>
          <button className="link" aria-label={`${i.name} isn't at home after all`}>
            Not at home
          </button>
        </form>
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
    <>
      <h3>Suggested · {suggested.length} to keep or drop</h3>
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
    </>
  );
}

// Keeping the staples list: change a staple's name, group or what to buy, remove it, or add one.
function EditStaples({ staples, suggested }: { staples: Staple[]; suggested: Staple[] }) {
  return (
    <details className="fold-card staples-fold">
      <summary>
        Your staples{" "}
        <span className="muted">
          · {staples.length === 0 ? "add things you always keep" : `${staples.length} kept`}
          {suggested.length > 0 && ` · ${suggested.length} suggested`}
        </span>
      </summary>
      {suggested.length > 0 && <Suggestions suggested={suggested} />}
      <h3>Kept</h3>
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

// The weekly check: everything the usual meals use in a week and the staples he keeps, by aisle, each to answer
// Have or Need. Open rows first; answered ones fold into "Checked this week", so what's left is all that shows. The
// bar on top counts down and answers the rest at once; at zero it says the week is done. Ticks are per week (its
// Sunday), so each week starts fresh. Staples are kept and suggested in a fold of their own, out of the way.
export function WeeklyCheck({ usual, staples }: { usual: UsualWeek; staples: Staple[] }) {
  const items = usual.groups.flatMap((g) => g.items);
  const open = usual.groups.map((g) => ({ ...g, items: g.items.filter((i) => !i.have && !i.onList) })).filter((g) => g.items.length > 0);
  const checked = items.filter((i) => i.have || i.onList);
  const rarely = usual.rarely ?? [];
  const suggested = usual.suggested ?? [];
  const key = (i: UsualItem) => (i.stapleId ? `s${i.stapleId}` : String(i.ingredientId));
  return (
    <section className="usual-week">
      <p className="muted">For each thing your usual meals and staples need this week: Have it at home, or Need it on the list.</p>
      <CheckBar
        week={usual.week}
        weekOf={shortDate(usual.week)}
        left={items.length - checked.length}
        atHome={checked.filter((i) => !i.onList).length}
        onList={checked.filter((i) => i.onList).length}
      />
      {open.map((g) => (
        <section key={g.title} className="shop-group">
          <h2>
            {g.title}
            {g.holds && <span className="shop-holds">{g.holds}</span>}
          </h2>
          <ul className="shop-list">
            {g.items.map((i) => (
              <OpenRow key={key(i)} week={usual.week} item={i} />
            ))}
          </ul>
        </section>
      ))}
      {checked.length > 0 && (
        <details className="fold-card usual-checked">
          <summary>
            Checked this week <span className="muted">· {checked.length}</span>
          </summary>
          <ul className="shop-list">
            {checked.map((i) => (
              <CheckedRow key={key(i)} week={usual.week} item={i} />
            ))}
          </ul>
        </details>
      )}
      {rarely.length > 0 && (
        <details className="fold-card usual-rarely-group">
          <summary>
            Rarely runs out <span className="muted">· {rarely.length} not due this week</span>
          </summary>
          <p className="muted">Checked every 4 weeks. Answer one to check it this week.</p>
          <ul className="shop-list">
            {rarely.map((i) => (
              <OpenRow key={key(i)} week={usual.week} item={i} />
            ))}
          </ul>
        </details>
      )}
      <EditStaples staples={staples.filter((st) => st.status === "kept")} suggested={suggested} />
    </section>
  );
}
