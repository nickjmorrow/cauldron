import Link from "next/link";
import { cookies } from "next/headers";
import { getDb } from "../../lib/db.ts";
import { CONTAINERS, KIND_TITLES, KINDS, listComponents, METHOD_TITLES, METHODS, type Component } from "../../lib/components.ts";
import { listTools } from "../../lib/equipment.ts";
import { parseSkipped, SKIP_COOKIE } from "../../lib/prep-filter.ts";
import { prepGuide } from "../../lib/prep-guide.ts";
import { prepWeek } from "../../lib/prep-week.ts";
import { removeComponentAction, saveComponentForm, setPrepSkipped } from "../actions.ts";
import { PrepGuideView } from "./guide.tsx";
import { PrepList } from "./week.tsx";

const round = (v: number) => (Math.round(v * 10) / 10).toLocaleString();
const EMPTY_ROWS = 3;

export default async function PrepPage({ searchParams }: { searchParams: Promise<{ edit?: string; error?: string }> }) {
  const { edit, error } = await searchParams;
  const all = listComponents();
  const skipped = parseSkipped((await cookies()).get(SKIP_COOKIE)?.value);
  const week = prepWeek(new Date(), all, skipped);
  const guide = prepGuide(undefined, skipped);
  const tools = listTools();
  const editing = all.find((c) => c.id === Number(edit));
  const db = getDb();
  const ingredients = db.prepare("SELECT id, name FROM ingredients ORDER BY name COLLATE NOCASE").all() as { id: number; name: string }[];
  const meals = db.prepare("SELECT id, name FROM meals ORDER BY name COLLATE NOCASE").all() as { id: number; name: string }[];

  return (
    <>
      <h1>Prep</h1>
      <p className="lede">Enough for half a week: prep twice a week. Amounts come from what each meal is made of and how many times a week you eat it (set on the Day page).</p>
      <PrepList week={week} skipped={skipped} skip={setPrepSkipped} />
      <PrepGuideView guide={guide} />

      <details className="more" open={!!editing || !!error}>
        <summary>What's made ahead ({all.length})</summary>
        <p className="lede">
          Each thing made ahead, what it is, how it's made, what one serving holds and which meals use it. Prep is worked out from these; a problem means the numbers here and the
          meal's ingredients disagree.
        </p>
        {error && (
          <p className="notice-line error" role="alert">
            {error}
          </p>
        )}
        {all.length === 0 && <p className="empty">Nothing here yet. Add the first one below.</p>}
        {all.length > 0 && (
          <div className="table-wrap">
            <table className="aligned">
              <thead>
                <tr>
                  <th>Made ahead</th>
                  <th>How</th>
                  <th className="num">Batch</th>
                  <th className="num">Eaten a week</th>
                  <th className="num">Keeps</th>
                  <th>In</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {KINDS.filter((k) => all.some((c) => c.kind === k)).map((kind) => [
                  <tr key={kind} className="group">
                    <th colSpan={7}>{KIND_TITLES[kind]}</th>
                  </tr>,
                  ...all.filter((c) => c.kind === kind).map((c) => <ComponentRow key={c.id} c={c} />),
                ])}
              </tbody>
            </table>
          </div>
        )}

        <details className="more" id="edit" open={!!editing || !!error}>
          <summary>{editing ? `Change ${editing.name}` : "Add something made ahead"}</summary>
          {/* The key empties the form when switching between adding and changing. */}
          <form key={editing?.id ?? "new"} action={saveComponentForm} className="profile-form">
            {editing && <input type="hidden" name="id" value={editing.id} />}
            <label>
              Name
              <input name="name" required maxLength={100} defaultValue={editing?.name} placeholder="Roast chicken" />
            </label>
            <label>
              Kind
              <select name="kind" defaultValue={editing?.kind ?? "meat"}>
                {KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_TITLES[k]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              How it's made
              <select name="method" defaultValue={editing?.method ?? "roast"}>
                {METHODS.map((m) => (
                  <option key={m} value={m}>
                    {METHOD_TITLES[m]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Batch
              <select name="scales" defaultValue={editing?.scales === false ? "0" : "1"}>
                <option value="1">Made in whatever amount the days need</option>
                <option value="0">A fixed batch (say how many servings)</option>
              </select>
            </label>
            <label>
              Servings in a fixed batch
              <input name="batchServings" type="number" step="any" min="0.1" defaultValue={editing?.batchServings ?? ""} />
            </label>
            <label>
              Servings per jar or container (empty if it isn't portioned)
              <input name="perContainer" type="number" step="any" min="0.1" defaultValue={editing?.perContainer ?? ""} />
            </label>
            <label>
              Container
              <select name="container" defaultValue={editing?.container ?? "container"}>
                {CONTAINERS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Keeps in the fridge (days, empty if not known)
              <input name="keepsDays" type="number" step="1" min="0" defaultValue={editing?.keepsDays || ""} />
            </label>
            <label className="row">
              <input type="checkbox" name="freezes" defaultChecked={editing?.freezes} /> Freezes well (kept in the freezer when a batch outlasts the fridge)
            </label>
            <label className="row">
              <input type="checkbox" name="stocked" defaultChecked={editing?.stocked} /> Keep on hand (listed on Prep even when no usual meal eats it)
            </label>
            <label>
              Oven °F (if the recipe says)
              <input name="ovenF" type="number" step="5" min="200" max="550" defaultValue={editing?.ovenF ?? ""} />
            </label>
            <label>
              Minutes (if the recipe says)
              <input name="minutes" type="number" step="1" min="1" defaultValue={editing?.minutes ?? ""} />
            </label>
            <label>
              It is this ingredient in meals (a sauce listed as one ingredient)
              <select name="makesIngredientId" defaultValue={editing?.makesIngredientId ?? ""}>
                <option value="">None: meals list what it's made of</option>
                {ingredients.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Recipe that says how it's made
              <select name="recipeId" defaultValue={editing?.recipeId ?? ""}>
                <option value="">The only one of its meals with a recipe (none if several have one)</option>
                {meals.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Steps, one per line (temperatures, times, what done looks like)
              <textarea name="steps" rows={5} defaultValue={editing?.steps.join("\n")} />
            </label>
            <label>
              On the day: how it goes into the meal (reheat, portion)
              <textarea name="serve" rows={2} defaultValue={editing?.serve} />
            </label>
            {tools.length > 0 && (
              <fieldset>
                <legend>Tools it uses</legend>
                {tools.map((t) => (
                  <label key={t.id} className="row">
                    <input type="checkbox" name="toolId" value={t.id} defaultChecked={editing?.tools.some((x) => x.id === t.id)} /> {t.name}
                    {!t.owned && <span className="muted"> (not owned)</span>}
                  </label>
                ))}
              </fieldset>
            )}
            <fieldset>
              <legend>One serving is made of (amounts in each ingredient's own servings)</legend>
              {[...(editing?.ingredients ?? []), ...Array<undefined>(EMPTY_ROWS).fill(undefined)].map((line, i) => (
                <div key={i} className="row">
                  <select name="ingredientId" aria-label="Ingredient" defaultValue={line?.ingredientId ?? ""}>
                    <option value="">Ingredient…</option>
                    {ingredients.map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.name}
                      </option>
                    ))}
                  </select>
                  <input name="ingredientQty" aria-label="Servings of it" type="number" step="any" min="0" size={6} defaultValue={line?.qty ?? ""} />
                  {line && <span className="muted">× {line.serving}</span>}
                </div>
              ))}
            </fieldset>
            <fieldset>
              <legend>Meals it's in (servings of it in one serving of the meal)</legend>
              {[...(editing?.meals ?? []), ...Array<undefined>(EMPTY_ROWS).fill(undefined)].map((use, i) => (
                <div key={i} className="row">
                  <select name="mealId" aria-label="Meal" defaultValue={use?.mealId ?? ""}>
                    <option value="">Meal…</option>
                    {meals.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                  <input name="mealServings" aria-label="Servings in one meal" type="number" step="any" min="0" size={6} defaultValue={use?.servings ?? ""} />
                </div>
              ))}
            </fieldset>
            <div className="row">
              <button className="primary">{editing ? "Save" : "Add"}</button>
              {editing && <Link href="/prep">Cancel</Link>}
              {editing && (
                <button className="link danger" formAction={removeComponentAction.bind(null, editing.id)} formNoValidate>
                  remove
                </button>
              )}
            </div>
          </form>
        </details>
      </details>
    </>
  );
}

function ComponentRow({ c }: { c: Component }) {
  return (
    <tr>
      <td>
        {c.name}
        <div className="used-in">{c.ingredients.map((i) => `${i.shopName || i.name} ${Math.round(i.qty * 1000) / 1000} × ${i.serving}`).join(" · ") || "no ingredients"}</div>
        {c.problems.map((p) => (
          <div key={p} className="bad">
            {p}
          </div>
        ))}
      </td>
      <td>
        {METHOD_TITLES[c.method]}
        <div className="used-in">{c.recipe ? <Link href={`/meals/${c.recipe.mealId}`}>{c.recipe.name} recipe</Link> : "no recipe"}</div>
        {c.perContainer && <div className="used-in">{`${round(c.perContainer)} per ${c.container}`}</div>}
      </td>
      <td className="num">{c.scales ? <span className="muted">as needed</span> : round(c.batchServings ?? 0)}</td>
      <td className="num">{c.perWeek > 0 ? round(c.perWeek) : <span className="muted">not eaten</span>}</td>
      <td className="num">
        {c.keepsDays ? `${c.keepsDays} d` : <span className="muted">–</span>}
        {c.freezes && <div className="used-in">freezes</div>}
      </td>
      <td>
        {c.meals.map((m) => (
          <div key={m.mealId}>
            <Link href={`/meals/${m.mealId}`}>{m.name}</Link>
            <span className="muted">
              {" "}
              · {round(m.timesPerWeek)}× a week{m.servings !== 1 && ` · ${round(m.servings)} servings each`}
            </span>
          </div>
        ))}
      </td>
      <td className="num">
        <Link href={`/prep?edit=${c.id}#edit`}>change</Link>
      </td>
    </tr>
  );
}
