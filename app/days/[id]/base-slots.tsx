import { RenameLabel } from "../../rename.tsx";
import { Select, type Option } from "../../select.tsx";
import type { Slot } from "../../../lib/queries.ts";
import { timesByOption } from "../../../lib/week.ts";
import { addOption, addSlot, moveSlot, removeOption, removeSlot, renamePart, renameSlot, setTimesAction } from "../../actions.ts";

const round = (n: number) => Math.round(n * 100) / 100;

const Chevron = ({ up }: { up?: boolean }) => (
  <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" style={up ? { transform: "rotate(180deg)" } : undefined}>
    <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

// Edit the base day: the slots and meals every version starts from. Meals in one part are variations; separate parts are eaten together.
// Each option says how many times a week it's eaten; left empty, it gets an equal share of the days its part's other
// options leave (shown as the field's placeholder). Prep and the usual week's shopping count from these.
export function BaseSlots({ slots, mealOptions }: { slots: Slot[]; mealOptions: Option[] }) {
  const times = timesByOption(slots);
  return (
    <aside aria-label="Base day slots">
      <h2 style={{ marginTop: 0 }}>Base day</h2>
      <div className="items">
        {slots.map((s, slotIndex) => {
          const together = s.parts.length > 1;
          const variations = s.parts.some((p) => p.options.length > 1);
          return (
            <div key={s.id} className="item">
              <div className="row">
                <b className="slot-name">
                  <RenameLabel
                    id={s.id}
                    name={s.name}
                    action={renameSlot}
                    after={
                      <span className="muted slot-meta">
                        {[together && `${s.parts.length} eaten together`, variations && "has variations"].filter(Boolean).join(" · ") || "same every time"}
                      </span>
                    }
                  />
                </b>
                <span className="grow" />
                <form action={moveSlot.bind(null, s.id, -1)}>
                  <button className="icon" aria-label={`Move ${s.name} earlier`} disabled={slotIndex === 0}>
                    <Chevron up />
                  </button>
                </form>
                <form action={moveSlot.bind(null, s.id, 1)}>
                  <button className="icon" aria-label={`Move ${s.name} later`} disabled={slotIndex === slots.length - 1}>
                    <Chevron />
                  </button>
                </form>
                <form action={removeSlot.bind(null, s.id)}>
                  <button className="link danger">remove slot</button>
                </form>
              </div>
              {s.parts.map((p, index) => (
                <div key={p.part} className="part">
                  {/* What the part is called (Sauce); a slot that is one thing needs no name. */}
                  {(together || p.name) && (
                    <div className="with part-name">
                      {index > 0 && <span aria-hidden="true">with </span>}
                      <RenameLabel id={p.part} name={p.name ?? ""} action={renamePart.bind(null, s.id)} unnamed={index > 0 ? null : <span>unnamed</span>} />
                    </div>
                  )}
                  {p.options.length > 1 && <div className="muted part-times">{round(p.options.reduce((sum, o) => sum + (times.get(o.optionId) ?? 0), 0))} of 7 days a week</div>}
                  {p.options.map((o) => (
                    <div key={o.optionId} className="option">
                      <span className="grow">
                        {o.meal.name}
                        {o.meal.status === "proposed" && <span className="badge proposed">proposed</span>}
                        <span className="muted block">
                          {Math.round(o.meal.totals.calories ?? 0)} kcal · {Math.round(o.meal.totals.protein ?? 0)} g protein
                        </span>
                      </span>
                      <span className="acts">
                        <form action={setTimesAction.bind(null, o.optionId)} className="row times-form">
                          <input
                            name="times"
                            type="number"
                            step="any"
                            min="0"
                            max="21"
                            size={4}
                            aria-label={`Times a week ${o.meal.name} is eaten`}
                            defaultValue={o.timesPerWeek ?? ""}
                            placeholder={String(round(times.get(o.optionId) ?? 0))}
                          />
                          <span className="muted">× a week</span>
                          <button className="link">set</button>
                        </form>
                        <form action={removeOption.bind(null, o.optionId)}>
                          <button className="link danger">remove</button>
                        </form>
                      </span>
                    </div>
                  ))}
                  <details className="variation">
                    <summary>add a variation</summary>
                    <form action={addOption} className="pick">
                      <input type="hidden" name="slot" value={s.id} />
                      <input type="hidden" name="part" value={p.part} />
                      <Select name="meal" required placeholder="Instead of this, I might have…" options={mealOptions} />
                      <button>Add</button>
                    </form>
                  </details>
                </div>
              ))}
              <form action={addOption} className="pick">
                <input type="hidden" name="slot" value={s.id} />
                <input type="hidden" name="part" value="new" />
                <Select name="meal" required placeholder={s.parts.length ? "Add something eaten with this…" : "Choose a meal…"} options={mealOptions} />
                <button>{s.parts.length ? "Add" : "Set"}</button>
              </form>
            </div>
          );
        })}
      </div>
      <form action={addSlot} className="add">
        <input name="name" aria-label="Slot name" placeholder="New slot (Lunch 2)" required />
        <button className="primary">Add slot</button>
      </form>
    </aside>
  );
}
