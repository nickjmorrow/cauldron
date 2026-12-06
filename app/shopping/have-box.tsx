"use client";
import { useOptimistic, useTransition } from "react";
import { setHaveAction } from "../actions.ts";

// The usual week's "at home" tick: shows at once, saves straight away.
export function HaveBox({ week, ingredientId, name, have }: { week: string; ingredientId: number; name: string; have: boolean }) {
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
          await setHaveAction(week, ingredientId, on);
        });
      }}
    />
  );
}
