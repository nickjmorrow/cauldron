"use client";
import { useOptimistic, useTransition } from "react";
import { setHaveAction, setStapleHaveAction } from "../actions.ts";

// The usual week's "at home" tick: shows at once, saves straight away. stapleId: the row is a staple, not an ingredient.
export function HaveBox({ week, ingredientId, stapleId, name, have }: { week: string; ingredientId: number; stapleId?: number; name: string; have: boolean }) {
  const [shown, show] = useOptimistic(have);
  const [, start] = useTransition();
  return (
    <input
      type="checkbox"
      className="box"
      checked={shown}
      aria-label={`${name} is at home`}
      onChange={(e) => {
        const on = e.target.checked;
        start(async () => {
          show(on);
          await (stapleId !== undefined ? setStapleHaveAction(week, stapleId, on) : setHaveAction(week, ingredientId, on));
        });
      }}
    />
  );
}
