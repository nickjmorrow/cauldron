import Link from "next/link";
import { cookies } from "next/headers";
import { getDb } from "../../lib/db.ts";
import { getStoreMap } from "../../lib/store-map.ts";
import { isShownWithFocus, NO_REASON, shoppingList, type ShoppingItem } from "../../lib/shopping.ts";
import { reasonColor } from "../../lib/reason-color.ts";
import { PhotoForm } from "./photo-form.tsx";
import { RefreshWhile } from "./refresh-while.tsx";
import { ReasonChips } from "./reason-chips.tsx";
import { ReasonEditor } from "./reason-editor.tsx";
import { ShopRow } from "./shop-row.tsx";
import { RarelyToggle, RarelyUndo } from "./rarely.tsx";
import { Tidy } from "./kept.tsx";
import { WeeklyCheck } from "./usual.tsx";
import { listStaples } from "../../lib/staples.ts";
import { usualWeek } from "../../lib/usual-week.ts";
import { addShoppingItem, clearShoppingDone, removeShoppingItem, setShoppingAisle } from "../actions.ts";

// What an item is for: the known reasons as checkboxes, and a field for a new one (several, with commas).
function ReasonPicker({ reasons, picked }: { reasons: string[]; picked: string[] }) {
  const options = [...picked, ...reasons.filter((r) => !picked.some((p) => p.toLowerCase() === r.toLowerCase()))];
  return (
    <details className="shop-for">
      <summary>For{picked.length > 0 && <span className="muted"> {picked.join(", ")}</span>}</summary>
      <div className="shop-for-body">
        <input name="newMeals" aria-label="New reason" placeholder="New reason (Stuffing, a party)" list="shop-meal-names" />
        {options.map((r) => (
          <label key={r} className="row">
            <input type="checkbox" name="meals" value={r} defaultChecked={picked.includes(r)} /> {r}
          </label>
        ))}
      </div>
    </details>
  );
}

// inPlace: in its aisle, even when checked off (kept there until the list is tidied), so it keeps its controls.
function Item({ item, reasons, inPlace = false }: { item: ShoppingItem; reasons: string[]; inPlace?: boolean }) {
  const underDone = item.done && !inPlace;
  return (
    // Keyed by what's saved, so a row that waited on a tap starts fresh once the change is in.
    <ShopRow key={String(item.done)} id={item.id} name={item.name} done={item.done}>
      <div className="shop-text">
        <span className="shop-name">{item.name}</span>
        {underDone ? (
          item.meals.length > 0 && <span className={`shop-meals reason-${reasonColor(item.meals[0])}`}>{item.meals.join(", ")}</span>
        ) : (
          <ReasonEditor id={item.id} name={item.name} picked={item.meals} reasons={reasons} />
        )}
        {(item.qty || item.note) && <span className="muted shop-detail">{[item.qtyShown ?? item.qty, item.note].filter(Boolean).join(" · ")}</span>}
      </div>
      {item.looking && (
        <span className="shop-looking" role="status">
          <span className="spinner" aria-hidden="true" /> Finding its aisle…
        </span>
      )}
      {item.photo && (
        <a href={`/api/shopping/${item.id}/photo?v=${encodeURIComponent(item.photo)}`} className="shop-thumb" aria-label={`Photo of ${item.name}`}>
          <img src={`/api/shopping/${item.id}/photo?v=${encodeURIComponent(item.photo)}`} alt="" loading="lazy" />
        </a>
      )}
      {item.rarely !== undefined && !underDone && <RarelyToggle target={{ itemId: item.id }} name={item.name} on={item.rarely} />}
      {!underDone && (
        <details className="shop-edit">
          <summary aria-label={`Change ${item.name}`}>Change</summary>
          <div className="shop-edit-body">
            <form action={setShoppingAisle.bind(null, item.id)} className="row">
              <input name="aisle" aria-label="Aisle" placeholder="Aisle (4, Produce)" defaultValue={item.aisle} size={14} />
              <button>Save aisle</button>
            </form>
            <PhotoForm id={item.id} hasPhoto={item.photo !== ""} />
            <form action={removeShoppingItem.bind(null, item.id)}>
              <button className="link danger">Remove</button>
            </form>
          </div>
        </details>
      )}
    </ShopRow>
  );
}

// The two views, as on the phone and the Mac: the list to buy, and the weekly check. Each says how much is in it.
function ViewSwitch({ week, open, left }: { week: boolean; open: number; left: number }) {
  return (
    <nav className="shop-switch" aria-label="Shopping">
      <Link href="/shopping" aria-current={week ? undefined : "page"}>
        To buy <span className="muted">{open}</span>
      </Link>
      <Link href="/shopping?view=week" aria-current={week ? "page" : undefined}>
        Weekly check <span className="muted">{left === 0 ? "✓" : `${left} left`}</span>
      </Link>
    </nav>
  );
}

export default async function Shopping({ searchParams }: { searchParams: Promise<{ focus?: string; view?: string }> }) {
  // Checked off since the list was last tidied: these stay in their aisle, crossed out (app/shopping/kept.tsx).
  const kept = new Set(
    ((await cookies()).get("shop_kept")?.value ?? "")
      .split(".")
      .map(Number)
      .filter((n) => Number.isInteger(n) && n > 0),
  );
  const { groups, done, reasons, hidden } = shoppingList(kept);
  // The one reason this browser is focused on for now ("" = no reason); never saved.
  const params = await searchParams;
  const focus = params.focus ?? null;
  const usual = usualWeek();
  const left = usual.groups.flatMap((g) => g.items).filter((i) => !i.have && !i.onList).length;
  if (params.view === "week")
    return (
      <>
        <h1>Shopping</h1>
        <ViewSwitch week open={groups.flatMap((g) => g.items).filter((i) => !i.done).length} left={left} />
        <WeeklyCheck usual={usual} staples={listStaples()} />
        <RarelyUndo />
      </>
    );
  const meals = getDb().prepare("SELECT id, name FROM meals ORDER BY name").all() as { id: number; name: string }[];

  const open = groups.flatMap((g) => g.items).filter((i) => !i.done);
  const keptCount = groups.reduce((n, g) => n + g.items.filter((i) => i.done).length, 0);
  // One chip per reason on the list (and any that's switched off), then one for items with no reason.
  const onList = reasons.filter((r) => hidden.includes(r) || open.some((i) => i.meals.some((m) => m.toLowerCase() === r.toLowerCase())));
  const chips = [...onList, ...(open.some((i) => i.meals.length === 0) || hidden.includes(NO_REASON) ? [NO_REASON] : [])];
  const count = (reason: string) => open.filter((i) => (reason === NO_REASON ? i.meals.length === 0 : i.meals.some((m) => m.toLowerCase() === reason.toLowerCase()))).length;
  const shown = groups.map((g) => ({ ...g, items: g.items.filter((i) => isShownWithFocus(i, hidden, focus)) })).filter((g) => g.items.length > 0);
  const hiddenCount = open.length - shown.reduce((n, g) => n + g.items.filter((i) => !i.done).length, 0);
  const looking = groups.some((g) => g.items.some((i) => i.looking));
  const storeMap = getStoreMap();

  return (
    <>
      <RefreshWhile active={looking} />
      <h1>Shopping</h1>
      <ViewSwitch week={false} open={open.length} left={left} />
      <p className="lede">Grouped by aisle. Switch a reason off to leave its items out of this trip; shift+click one to see only its items.</p>

      <div className="shop-bar">
        <form action={addShoppingItem} className="shop-add">
          <input name="name" aria-label="Item" placeholder="Add an item (celery)" required />
          <input name="qty" aria-label="How much" placeholder="How much (1 bunch)" size={14} />
          <input name="aisle" aria-label="Aisle" placeholder="Aisle (optional)" size={12} />
          <ReasonPicker reasons={reasons} picked={[]} />
          <button className="primary">Add</button>
        </form>
        <datalist id="shop-meal-names">
          {meals.map((m) => (
            <option key={m.id} value={m.name} />
          ))}
        </datalist>

        <Tidy count={keptCount} />
        {chips.length > 0 && (
          <ReasonChips focus={focus} chips={chips.map((r) => ({ reason: r, title: r === NO_REASON ? "No reason" : r, count: count(r), hidden: hidden.includes(r) }))} />
        )}
      </div>

      {shown.length === 0 && done.length === 0 && (
        <p className="empty">
          {focus !== null
            ? `Nothing left for ${focus === NO_REASON ? "no reason" : focus}.`
            : hiddenCount > 0
              ? "Nothing for this trip. Everything left is for a reason that's switched off."
              : "Nothing on the list yet."}
        </p>
      )}
      {shown.map((g) => (
        <section key={g.title} className="shop-group">
          <h2>
            {g.title}
            {g.holds && <span className="shop-holds">{g.holds}</span>}
          </h2>
          <ul className="shop-list">
            {g.items.map((i) => (
              <Item key={i.id} item={i} reasons={reasons} inPlace />
            ))}
          </ul>
        </section>
      ))}
      <RarelyUndo />
      {done.length > 0 && (
        <details className="fold-card shop-done">
          <summary>
            <span className="done-mark" aria-hidden="true">
              ✓
            </span>
            Done {done.length}
          </summary>
          <ul className="shop-list">
            {done.map((i) => (
              <Item key={i.id} item={i} reasons={reasons} />
            ))}
          </ul>
          <form action={clearShoppingDone}>
            <button>Clear done</button>
          </form>
        </details>
      )}

      <details className="more">
        <summary>
          Store map <span className="muted">({storeMap.length} aisles known)</span>
        </summary>
        <p className="muted">
          What each aisle holds, and the items known to be in it. New items are placed in the aisle that holds their kind of thing; type an aisle once and it's remembered.
        </p>
        {storeMap.length > 0 && (
          <dl className="shop-map-list">
            {storeMap.map((a) => (
              <div key={a.aisle}>
                <dt>Aisle {a.aisle}</dt>
                <dd>
                  {a.holds && <span className="shop-holds-map">{a.holds}</span>}
                  {a.items.length > 0 && <span>{a.items.join(", ")}</span>}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </details>
    </>
  );
}
