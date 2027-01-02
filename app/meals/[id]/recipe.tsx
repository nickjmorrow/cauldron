import Link from "next/link";
import type { Block, IngredientGroup, RecipeLayout, Run } from "../../../lib/recipe-view.ts";
import { JumpLink } from "./jump.tsx";

// A recipe as read at the counter: what it takes, a way to jump around, the ingredients by what they're for with the
// amounts standing out, the instructions as numbered cards, and the long notes folded until wanted. The parsing is
// lib/recipe-view.ts, shared with the apps.
export function RecipeReader({ layout, tags }: { layout: RecipeLayout; tags: string[] }) {
  const { facts, summary, ingredients, blocks } = layout;
  const jumps = [...(ingredients.length > 0 ? [{ id: "ingredients", title: "Ingredients" }] : []), ...blocks.filter((b) => !b.warning)];
  return (
    <div className="recipe">
      {summary.length > 0 && (
        <div className="recipe-summary">
          {summary.map((l, i) => (
            <p key={i}>
              <Runs runs={l.runs} />
            </p>
          ))}
        </div>
      )}
      {(facts.length > 0 || tags.length > 0) && (
        <ul className="recipe-facts" aria-label="At a glance">
          {facts.map((f) => (
            <li key={f}>{f}</li>
          ))}
          {tags.map((t) => (
            <li key={t} className="tag-fact">
              {t}
            </li>
          ))}
        </ul>
      )}
      {jumps.length > 1 && (
        <nav className="recipe-jumps" aria-label="In this recipe">
          {jumps.map((j) => (
            <JumpLink key={j.id} to={`r-${j.id}`}>
              {j.title}
            </JumpLink>
          ))}
        </nav>
      )}
      {blocks
        .filter((b) => b.warning)
        .map((b) => (
          <section key={b.id} id={`r-${b.id}`} className="recipe-warning">
            <h2>{b.title}</h2>
            <Bullets lines={b.lines} />
          </section>
        ))}
      <div className={ingredients.length > 0 && blocks.length > 0 ? "recipe-columns" : undefined}>
        {ingredients.length > 0 && <Ingredients groups={ingredients} />}
        <div className="recipe-blocks">
          {blocks
            .filter((b) => !b.warning)
            .map((b) => (
              <BlockView key={b.id} block={b} />
            ))}
        </div>
      </div>
    </div>
  );
}

function Ingredients({ groups }: { groups: IngredientGroup[] }) {
  return (
    <section id="r-ingredients" className="recipe-ingredients">
      <h2>Ingredients</h2>
      {groups.map((g) => (
        <div key={g.title} className="recipe-card">
          {g.title && <h3>{g.title}</h3>}
          <ul>
            {g.lines.map((l, i) => (
              <li key={i}>
                <span className="amount">{l.amount}</span>
                <span className="thing">
                  <Runs runs={l.runs} />
                  {l.optional && <span className="tag">optional</span>}
                  {l.note.length > 0 && (
                    <span className="note">
                      <Runs runs={l.note} />
                    </span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function BlockView({ block }: { block: Block }) {
  const body =
    block.kind === "steps" ? (
      <ol className="recipe-steps">
        {block.steps.map((s) => (
          <li key={s.number} className="recipe-card">
            <span className="step-number" aria-hidden="true">
              {s.number}
            </span>
            <div>
              {s.title && <h3>{s.title}</h3>}
              {s.runs.length > 0 && (
                <p>
                  <Runs runs={s.runs} />
                </p>
              )}
              {s.notes.length > 0 && <Bullets lines={s.notes} />}
            </div>
          </li>
        ))}
      </ol>
    ) : (
      <Bullets lines={block.lines} />
    );
  // Steps are the point, so they never fold; the rest fold, the long ones shut.
  return block.kind === "steps" ? (
    <section id={`r-${block.id}`} className="recipe-block">
      <h2>{block.title}</h2>
      {body}
    </section>
  ) : (
    <details id={`r-${block.id}`} className="recipe-block recipe-fold" open={block.open}>
      <summary>
        <h2>{block.title}</h2>
      </summary>
      {body}
    </details>
  );
}

function Bullets({ lines }: { lines: Block["lines"] }) {
  return (
    <ul className="recipe-bullets">
      {lines.map((l, i) => (
        <li key={i} style={{ marginLeft: `${l.depth * 1.25}em` }}>
          <Runs runs={l.runs} />
        </li>
      ))}
    </ul>
  );
}

function Runs({ runs }: { runs: Run[] }) {
  return runs.map((r, i) => {
    const className = [r.time && "time", r.cue && "cue"].filter(Boolean).join(" ") || undefined;
    const text = r.bold ? <strong>{r.text}</strong> : r.text;
    if (r.mealId)
      return (
        <Link key={i} href={`/meals/${r.mealId}`}>
          {text}
        </Link>
      );
    if (r.url)
      return (
        <a key={i} href={r.url} target="_blank" rel="noreferrer">
          {text}
        </a>
      );
    return (
      <span key={i} className={className}>
        {text}
      </span>
    );
  });
}
