import Link from "next/link";
import type { PrepTask } from "../../lib/prep-week.ts";

// Everything about a prep step that isn't on its short row: the step in full with each amount (a thaw names the
// batches it takes from), anything to know, and which meals it's for and how often. Shown above the recipe it links to,
// or folded under the row when it has no recipe.
export function PrepStepDetail({ task }: { task: PrepTask }) {
  return (
    <div className="prep-detail">
      {task.text && <p className="prep-text">{task.text}</p>}
      {task.allShort && <p className="prep-text">Ticking this step counts for all meals: {task.allShort}.</p>}
      {task.amounts.length > 1 && (
        <ul className="prep-amounts">
          {task.amounts.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
      {task.note && <p className="prep-text">{task.note}</p>}
      {task.steps?.length > 0 && (
        <ol className="prep-amounts">
          {task.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
      )}
      {task.serve && <p className="prep-text">On the day: {task.serve}</p>}
      {task.tools?.length > 0 && <p className="prep-for-meals muted">Tools: {task.tools.map((t) => (t.owned ? t.name : `${t.name} (not owned)`)).join(", ")}</p>}
      <p className="prep-for-meals muted">
        {task.forText}{" "}
        {task.forMeals.map((m, i) => (
          <span key={m.mealId}>
            {i > 0 && " · "}
            <Link href={`/meals/${m.mealId}`}>{m.name}</Link>
          </span>
        ))}
      </p>
    </div>
  );
}
