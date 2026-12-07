"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import type { Ticked } from "../../lib/usual-week.ts";
import { addAllUsualAction, haveAllUsualAction, undoAction } from "../actions.ts";
import { UNDO_NOTE } from "../undo-keys.tsx";

type Done = ({ kind: "need"; ids: number[] } | { kind: "have"; ticked: Ticked }) & { key: string | null };

// The top of the weekly check, pinned while it scrolls: how far along it is, and the two ways to answer every row
// still open at once ("Need the other N" puts them on the list, "Have the other N" ticks them as at home), each with
// Undo. Once nothing is left: the week's answer in one line, and the way back to the list.
export function CheckBar({ week, weekOf, left, atHome, onList }: { week: string; weekOf: string; left: number; atHome: number; onList: number }) {
  const [last, setLast] = useState<Done | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const total = left + atHome + onList;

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
  const said = last && (last.kind === "need" ? `Put ${last.ids.length} on the list.` : `Ticked ${last.ticked.ingredientIds.length + last.ticked.stapleIds.length} as at home.`);

  if (left === 0)
    return (
      <div className="check-bar finished" role="status">
        <p>
          <strong>Week of {weekOf} checked.</strong> {onList} on your list, {atHome} at home. {said}
          {undo}
        </p>
        <Link className="button primary" href="/shopping">
          See the list
        </Link>
      </div>
    );
  return (
    <div className="check-bar">
      <p>
        <strong>{left} left to check</strong>{" "}
        <span className="muted">
          · {total - left} of {total} done
        </span>{" "}
        {said}
        {undo}
      </p>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await addAllUsualAction(week);
            if ("error" in result) setError(result.error);
            else setLast({ kind: "need", ids: result.ids, key: result.undo });
          })
        }
      >
        Need the other {left}
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await haveAllUsualAction(week);
            if ("error" in result) setError(result.error);
            else setLast({ kind: "have", ticked: result.ticked, key: result.undo });
          })
        }
      >
        Have the other {left}
      </button>
      {error && <span className="bad">{error}</span>}
    </div>
  );
}
