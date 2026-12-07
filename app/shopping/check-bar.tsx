"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { addAllUsualAction, resetWeekAction, undoAction } from "../actions.ts";
import { UNDO_NOTE } from "../undo-keys.tsx";

// The top of the weekly check, pinned while it scrolls: how many are left, and the one finishing action, which puts
// everything still unmarked on the list (with Undo). Once nothing is left: what the week came to, and the way to the list.
// "Reset", a quiet menu on its own line away from the main button: each choice says how many it changes, asks once and
// has Undo; one with nothing to change is disabled. None touches To buy.
type Resets = { have: number; waiting: number; marked: number };
type Choice = { what: "have" | "rarelyNow" | "unmarkRarely" | "startOver"; label: string; count: number; ask: string; done: string };

// The Reset menu's choices, smallest first; "Unmark all rarely" changes the setting itself, so it sits apart, last.
function choices({ have, waiting, marked }: Resets): Choice[] {
  return [
    { what: "have", label: `Reset "Have it" (${have})`, count: have, ask: `Open the ${have} marked at home this week again?`, done: "open again" },
    {
      what: "rarelyNow",
      label: `Check rarely items now (${waiting})`,
      count: waiting,
      ask: `Bring the ${waiting} waiting rarely items into this week's check? They stay marked Rarely.`,
      done: "brought into this week",
    },
    {
      what: "startOver",
      label: `Start the week over (${have + waiting})`,
      count: have + waiting,
      ask: `Start this week's check over? The ${have} marked at home open again and the ${waiting} waiting rarely items come in. To buy stays as it is.`,
      done: "open again",
    },
    {
      what: "unmarkRarely",
      label: `Unmark all rarely (${marked})`,
      count: marked,
      ask: `Take "Rarely runs out" off all ${marked}? Each is checked every week again.`,
      done: "unmarked as rarely",
    },
  ];
}

export function CheckBar({ week, weekOf, left, atHome, onList, resets }: { week: string; weekOf: string; left: number; atHome: number; onList: number; resets: Resets }) {
  const [last, setLast] = useState<{ count: number; key: string | null } | null>(null);
  const [reset, setReset] = useState<{ count: number; key: string | null; done: string } | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  const undo = last?.key && (
    <button
      type="button"
      className="link"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const result = await undoAction(last.key);
          setLast(null);
          if ("error" in result) window.dispatchEvent(new CustomEvent(UNDO_NOTE, { detail: result.error }));
        })
      }
    >
      Undo
    </button>
  );

  const startOver = (
    <details className="reset-menu">
      <summary>Reset</summary>
      <div className="reset-choices">
        {choices(resets).map((c) => (
          <button
            key={c.what}
            type="button"
            className={c.what === "unmarkRarely" ? "link apart" : "link"}
            disabled={pending || c.count === 0}
            onClick={(e) => {
              if (!window.confirm(c.ask)) return;
              (e.currentTarget.closest("details") as HTMLDetailsElement).open = false;
              start(async () => {
                const result = await resetWeekAction(week, c.what);
                if ("error" in result) setError(result.error);
                else {
                  setLast(null);
                  setReset({ count: result.count, key: result.undo, done: c.done });
                }
              });
            }}
          >
            {c.label}
          </button>
        ))}
      </div>
    </details>
  );
  const undoReset = reset?.key && (
    <span className="muted">
      {" "}
      · Reset: {reset.count} {reset.done}.{" "}
      <button
        type="button"
        className="link"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await undoAction(reset.key);
            setReset(null);
            if ("error" in result) window.dispatchEvent(new CustomEvent(UNDO_NOTE, { detail: result.error }));
          })
        }
      >
        Undo
      </button>
    </span>
  );

  if (left === 0)
    return (
      <div className="check-bar finished" role="status">
        <p>
          <strong>Week of {weekOf} done:</strong> {last ? `added ${last.count} to To buy` : `${onList} on To buy`}, {atHome} at home.
          {undo}
          {undoReset}
        </p>
        {startOver}
        <Link className="button primary" href="/shopping">
          See To buy
        </Link>
      </div>
    );
  return (
    <div className="check-bar">
      <p>
        <strong>{left} left</strong>{" "}
        <span className="muted">
          · {atHome} at home{onList > 0 && ` · ${onList} already on To buy`}
        </span>
        {undoReset}
      </p>
      <button
        type="button"
        className="primary"
        disabled={pending}
        title="Everything not marked as at home goes on To buy, for its meals"
        onClick={() =>
          start(async () => {
            const result = await addAllUsualAction(week);
            if ("error" in result) setError(result.error);
            else setLast({ count: result.ids.length, key: result.undo });
          })
        }
      >
        Add the other {left} to To buy
      </button>
      {error && <span className="bad">{error}</span>}
      <div className="start-over-row">{startOver}</div>
    </div>
  );
}
