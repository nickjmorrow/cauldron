"use client";
import { useState, useTransition } from "react";
import { addAllUsualAction, undoAddAllAction } from "../actions.ts";

// The usual week's "Add all unticked", at the top of the week (disabled with "Nothing to add" when every item is
// ticked or on the list): asks first, then says how many went on the list, with Undo.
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
  return (
    <p className="usual-added">
      <button
        type="button"
        className="primary"
        disabled={pending || count === 0}
        onClick={() => {
          if (!window.confirm(`Put all ${count} unticked items on the list?`)) return;
          start(async () => {
            const result = await addAllUsualAction(week);
            if ("error" in result) setError(result.error);
            else setAdded(result.ids);
          });
        }}
      >
        {count > 0 ? `Add all unticked (${count})` : "Nothing to add"}
      </button>
      {error && <span className="bad">{error}</span>}
    </p>
  );
}
