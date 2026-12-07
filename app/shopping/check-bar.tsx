"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { addAllUsualAction, undoAction } from "../actions.ts";
import { UNDO_NOTE } from "../undo-keys.tsx";

// The top of the weekly check, pinned while it scrolls: how many are left, and the one finishing action, which puts
// everything still unmarked on the list (with Undo). Once nothing is left: what the week came to, and the way to the list.
export function CheckBar({ week, weekOf, left, atHome, onList }: { week: string; weekOf: string; left: number; atHome: number; onList: number }) {
  const [last, setLast] = useState<{ count: number; key: string | null } | null>(null);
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

  if (left === 0)
    return (
      <div className="check-bar finished" role="status">
        <p>
          <strong>Week of {weekOf} done:</strong> {last ? `added ${last.count} to To buy` : `${onList} on To buy`}, {atHome} at home.
          {undo}
        </p>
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
    </div>
  );
}
