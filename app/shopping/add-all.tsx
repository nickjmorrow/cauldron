"use client";
import { useState, useTransition } from "react";
import { addAllUsualAction, undoAddAllAction } from "../actions.ts";

// The usual week's "Add all unticked": asks first, then says how many went on the list, with Undo.
export function AddAllButton({ week, count }: { week: string; count: number }) {
  const [added, setAdded] = useState<number[] | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  if (added)
    return (
      <p className="usual-added" role="status">
        {added.length === 0 ? "Nothing to add." : `Added ${added.length} to the list.`}
        {added.length > 0 && (
          <button
            type="button"
            className="link"
            disabled={pending}
            onClick={() =>
              start(async () => {
                await undoAddAllAction(added);
                setAdded(null);
              })
            }
          >
            Undo
          </button>
        )}
      </p>
    );
  if (count === 0) return null;
  return (
    <p className="usual-added">
      <button
        type="button"
        className="primary"
        disabled={pending}
        onClick={() => {
          if (!window.confirm(`Put all ${count} unticked items on the list?`)) return;
          start(async () => {
            const result = await addAllUsualAction(week);
            if ("error" in result) setError(result.error);
            else setAdded(result.ids);
          });
        }}
      >
        Add all unticked ({count})
      </button>
      {error && <span className="bad">{error}</span>}
    </p>
  );
}
