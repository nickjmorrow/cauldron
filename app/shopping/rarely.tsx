"use client";
import { UNDO_NOTE } from "../undo-keys.tsx";
import { useEffect, useOptimistic, useState, useTransition } from "react";
import { setItemRarelyAction, setRarelyAction, setStapleRarelyAction, undoAction } from "../actions.ts";

// What a "Rarely runs out" switch marks: an ingredient or a staple of the usual week, or a shopping item (what it was
// added for).
export type RarelyTarget = { ingredientId: number } | { stapleId: number } | { itemId: number };

const send = (t: RarelyTarget, on: boolean) =>
  "itemId" in t ? setItemRarelyAction(t.itemId, on) : "stapleId" in t ? setStapleRarelyAction(t.stapleId, on) : setRarelyAction(t.ingredientId, on);

type Change = { name: string; on: boolean; key: string | null | undefined };
const EVENT = "rarely-changed";

// The switch at a row's trailing edge: one click, filled with a tick when on. Tells the Undo toast what changed.
export function RarelyToggle({ target, name, on }: { target: RarelyTarget; name: string; on: boolean }) {
  const [shown, show] = useOptimistic(on);
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="rarely-toggle"
      aria-pressed={shown}
      disabled={pending}
      aria-label={`${name} rarely runs out`}
      title={shown ? "Rarely runs out: checked every 4 weeks. Click to check it every week" : "Rarely runs out? Click to check it only every 4 weeks"}
      onClick={() =>
        start(async () => {
          show(!shown);
          const key = await send(target, !shown);
          window.dispatchEvent(new CustomEvent<Change>(EVENT, { detail: { name, on: !shown, key } }));
        })
      }
    >
      {shown ? "Rarely runs out ✓" : "Rarely runs out"}
    </button>
  );
}

// The last change, with Undo, fixed at the bottom of the window so it's seen wherever the row went.
export function RarelyUndo() {
  const [last, setLast] = useState<Change | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    const on = (e: Event) => setLast((e as CustomEvent<Change>).detail);
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  useEffect(() => {
    if (!last) return;
    const t = window.setTimeout(() => setLast(null), 8000);
    return () => clearTimeout(t);
  }, [last]);
  if (!last?.key) return null;
  const key = last.key;
  return (
    <p className="rarely-undo" role="status">
      {last.on ? `${last.name}: rarely runs out` : `${last.name}: every week`}
      <button
        type="button"
        className="link"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const result = await undoAction(key);
            setLast(null);
            if ("error" in result) window.dispatchEvent(new CustomEvent(UNDO_NOTE, { detail: result.error }));
          })
        }
      >
        Undo
      </button>
    </p>
  );
}
