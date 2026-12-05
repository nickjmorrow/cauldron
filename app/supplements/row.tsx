"use client";
import Link from "next/link";
import { useState, useTransition } from "react";

type Option = { value: string; label: string };
export type RowSupplement = {
  id: number;
  name: string;
  product: string;
  amount: string;
  perDay: number;
  time: string;
  withFood: boolean;
  note: string;
  status: string;
  reason: string;
};
type Change = Partial<Omit<RowSupplement, "id">>;

const MAX_PER_DAY = 12;

// One supplement in the list, with everything about taking it changeable where it stands: a change saves as soon
// as it's made (text when you leave the field). adds: what it gives a day, already in words.
export function SupplementRow({
  supplement: s,
  adds,
  times,
  statuses,
  action,
}: {
  supplement: RowSupplement;
  adds: string;
  times: Option[];
  statuses: Option[];
  action: (id: number, change: Change) => Promise<string | void>;
}) {
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const save = (change: Change) =>
    start(async () => {
      setError((await action(s.id, change)) ?? "");
    });
  const saveText = (field: "amount" | "reason", value: string) => {
    if (value.trim() !== s[field]) save({ [field]: value.trim() });
  };
  const often = s.perDay === 1 ? "time a day" : "times a day";

  return (
    <li className={`supp${s.status === "suggested" ? " proposed" : ""}`} aria-busy={pending}>
      <div className="supp-what">
        <span className="supp-name">
          {s.name}
          {s.status === "suggested" && <span className="badge proposed">suggested</span>}
        </span>
        {s.product && <span className="used-in">{s.product}</span>}
        {s.note && <span className="used-in">{s.note}</span>}
        {adds && <span className="used-in">adds {adds}</span>}
      </div>
      <div className="supp-how">
        <label>
          <span className="sr-only">How much of {s.name} each time</span>
          <input
            key={s.amount}
            className="supp-amount"
            defaultValue={s.amount}
            maxLength={300}
            placeholder="how much"
            onBlur={(e) => saveText("amount", e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </label>
        <span className="supp-often">
          <button type="button" className="step" aria-label={`Take ${s.name} one time fewer a day`} disabled={s.perDay <= 1} onClick={() => save({ perDay: s.perDay - 1 })}>
            −
          </button>
          <span>
            <b>{s.perDay}</b> {often}
          </span>
          <button
            type="button"
            className="step"
            aria-label={`Take ${s.name} one more time a day`}
            disabled={s.perDay >= MAX_PER_DAY}
            onClick={() => save({ perDay: s.perDay + 1 })}
          >
            +
          </button>
        </span>
        <label>
          <span className="sr-only">When {s.name} is taken</span>
          <select value={s.time} onChange={(e) => save({ time: e.target.value })}>
            {times.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="supp-food">
          <input type="checkbox" checked={s.withFood} onChange={(e) => save({ withFood: e.target.checked })} />
          with food
        </label>
        <label>
          <span className="sr-only">Status of {s.name}</span>
          <select value={s.status} onChange={(e) => save({ status: e.target.value })}>
            {statuses.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <Link href={`/supplements?edit=${s.id}#edit`}>more</Link>
      </div>
      {s.status === "stopped" && (
        <label className="supp-reason">
          Why you stopped
          <input
            key={s.reason}
            defaultValue={s.reason}
            maxLength={300}
            placeholder="add a reason"
            onBlur={(e) => saveText("reason", e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          />
        </label>
      )}
      {error && (
        <span className="field-error" role="alert">
          {error}
        </span>
      )}
    </li>
  );
}
