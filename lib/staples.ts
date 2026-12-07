// Staples: things kept in the house that no usual meal accounts for (oils, spices, tinned goods, freezer basics, juice
// and snacks for guests). They're stored rows he keeps, not worked out from meals. Kept staples are checked in the
// usual week (lib/usual-week.ts) in their own groups, with the same at-home tick, Add, "Add all unticked" and "Rarely
// runs out" as the meals' ingredients. Suggested ones are ideas awaiting a yes or no: they never count or get added
// until accepted. Dropped ones stay stored so the same idea isn't suggested again.
import { getDb } from "./db.ts";
import { dayString, sundayOf } from "./prep-week.ts";
import { addItem, type ShoppingItem } from "./shopping.ts";

export type StapleStatus = "kept" | "suggested" | "dropped";
// group: the group it shows under. buy: what to buy when it's out. checkEvery: weeks between checks.
export type Staple = { id: number; name: string; group: string; buy: string; checkEvery: number; status: StapleStatus; reason: string };

// The groups, in the order they show; any other group a staple is given shows after these.
export const STAPLE_GROUPS = ["Pantry", "Spices & seasonings", "Fridge", "Freezer", "Baking", "For hosting"];
const STATUSES: StapleStatus[] = ["kept", "suggested", "dropped"];
const MAX_TEXT = 200;

type Row = { id: number; name: string; grp: string; buy: string; check_every_weeks: number; status: StapleStatus; reason: string };
const fromRow = (r: Row): Staple => ({ id: r.id, name: r.name, group: r.grp, buy: r.buy, checkEvery: r.check_every_weeks, status: r.status, reason: r.reason });

export const groupOrder = (group: string) => {
  const i = STAPLE_GROUPS.indexOf(group);
  return i === -1 ? STAPLE_GROUPS.length : i;
};

const byGroupThenName = (a: { group: string; name: string }, b: { group: string; name: string }) =>
  groupOrder(a.group) - groupOrder(b.group) || a.group.localeCompare(b.group) || a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

// Every staple but the dropped ones, by group then name.
export function listStaples(status?: StapleStatus): Staple[] {
  const rows = getDb()
    .prepare(status ? "SELECT * FROM staples WHERE status = ?" : "SELECT * FROM staples WHERE status != 'dropped'")
    .all(...(status ? [status] : [])) as unknown as Row[];
  return rows.map(fromRow).sort(byGroupThenName);
}

export function getStaple(id: number): Staple | undefined {
  const row = getDb().prepare("SELECT * FROM staples WHERE id = ?").get(id) as unknown as Row | undefined;
  return row && fromRow(row);
}

export type StapleChange = Partial<Omit<Staple, "id">>;

// Checks a staple from outside: {name, group, buy, checkEvery, status, reason}. needsName for a new one.
export function parseStaple(input: unknown, { needsName = false } = {}): StapleChange | { error: string } {
  if (typeof input !== "object" || input === null) return { error: "Send a JSON object." };
  const body = input as Record<string, unknown>;
  const change: StapleChange = {};
  for (const field of ["name", "group", "buy", "reason"] as const) {
    if (body[field] === undefined) continue;
    if (typeof body[field] !== "string") return { error: `${field} must be text.` };
    const text = (body[field] as string).trim();
    if (text.length > MAX_TEXT) return { error: `${field} is over ${MAX_TEXT} characters.` };
    if ((field === "name" || field === "group") && text === "") return { error: `${field} can't be empty.` };
    change[field] = text;
  }
  if (needsName && !change.name) return { error: "A staple needs a name." };
  if (body.checkEvery !== undefined) {
    const n = body.checkEvery;
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > 52) return { error: "checkEvery must be a whole number of weeks, 1 to 52." };
    change.checkEvery = n as number;
  }
  if (body.status !== undefined) {
    if (!STATUSES.includes(body.status as StapleStatus)) return { error: 'status must be "kept", "suggested" or "dropped".' };
    change.status = body.status as StapleStatus;
  }
  return change;
}

const sameName = (name: string) => getDb().prepare("SELECT id, status FROM staples WHERE name = ? COLLATE NOCASE").get(name) as { id: number; status: StapleStatus } | undefined;

// Adds a staple (kept, unless the change says suggested). A name already there is refused, unless it was dropped or
// only suggested and this one is kept: then that row becomes this one.
export function addStaple(change: StapleChange & { name: string }): Staple | { error: string } {
  const status = change.status ?? "kept";
  const existing = sameName(change.name);
  if (existing) {
    if (existing.status === "kept" || status !== "kept") return { error: `${change.name} is already a staple.` };
    return updateStaple(existing.id, { group: "Pantry", buy: "", reason: "", ...change, status })!;
  }
  const id = Number(
    getDb()
      .prepare("INSERT INTO staples (name, grp, buy, check_every_weeks, status, reason) VALUES (?, ?, ?, ?, ?, ?)")
      .run(change.name, change.group || "Pantry", change.buy ?? "", change.checkEvery ?? 1, status, change.reason ?? "").lastInsertRowid,
  );
  return getStaple(id)!;
}

export function updateStaple(id: number, change: StapleChange): Staple | { error: string } | undefined {
  const current = getStaple(id);
  if (!current) return undefined;
  if (change.name && change.name.toLowerCase() !== current.name.toLowerCase()) {
    const other = sameName(change.name);
    if (other && other.id !== id) return { error: `${change.name} is already a staple.` };
  }
  const next = { ...current, ...change };
  getDb()
    .prepare("UPDATE staples SET name = ?, grp = ?, buy = ?, check_every_weeks = ?, status = ?, reason = ? WHERE id = ?")
    .run(next.name, next.group, next.buy, next.checkEvery, next.status, next.reason, id);
  return getStaple(id);
}

export function removeStaple(id: number): boolean {
  return getDb().prepare("DELETE FROM staples WHERE id = ?").run(id).changes > 0;
}

// Accepts every suggestion (they become kept) or drops them all. Returns how many changed.
export function settleSuggestions(to: "kept" | "dropped"): number {
  return getDb().prepare("UPDATE staples SET status = ? WHERE status = 'suggested'").run(to).changes as number;
}

// Ticks a kept staple as at home for the week starting on this Sunday, or takes the tick back.
export function setStapleHave(week: string, id: number, have: boolean): void {
  const db = getDb();
  if (!db.prepare("SELECT 1 FROM staples WHERE id = ?").get(id)) throw new Error("No staple with that id.");
  if (have) {
    db.prepare("INSERT OR IGNORE INTO staple_have (week, staple_id) VALUES (?, ?)").run(week, id);
    db.prepare("UPDATE staples SET rarely_from = NULL WHERE id = ?").run(id); // ticking brings it back
  } else db.prepare("DELETE FROM staple_have WHERE week = ? AND staple_id = ?").run(week, id);
}

// How many weeks apart a staple is checked; marking it (more than 1) holds it back from this week, as for ingredients.
export function setStapleCheckEvery(id: number, weeks: number, now = new Date()): void {
  const from = weeks > 1 ? dayString(sundayOf(now)) : null;
  const changed = getDb().prepare("UPDATE staples SET check_every_weeks = ?, rarely_from = ? WHERE id = ?").run(weeks, from, id);
  if (changed.changes === 0) throw new Error("No staple with that id.");
}

// The week each staple was marked "Rarely runs out", while it's held back from then.
export function staplesRarelyFrom(): Map<number, string> {
  const rows = getDb().prepare("SELECT id, rarely_from FROM staples WHERE rarely_from IS NOT NULL").all() as { id: number; rarely_from: string }[];
  return new Map(rows.map((r) => [r.id, r.rarely_from]));
}

// The week "Check rarely items now" made each staple due, where it did.
export function staplesCheckNow(): Map<number, string> {
  const rows = getDb().prepare("SELECT id, check_now FROM staples WHERE check_now IS NOT NULL").all() as { id: number; check_now: string }[];
  return new Map(rows.map((r) => [r.id, r.check_now]));
}

// The last week each staple was checked (ticked as at home, or put on the list from the usual week).
export function staplesLastChecked(upTo: string): Map<number, string> {
  const rows = getDb()
    .prepare(
      `SELECT staple_id, MAX(week) AS week FROM (
         SELECT staple_id, week FROM staple_have UNION ALL SELECT staple_id, week FROM staple_added
       ) WHERE week <= ? GROUP BY staple_id`,
    )
    .all(upTo) as { staple_id: number; week: string }[];
  return new Map(rows.map((r) => [r.staple_id, r.week]));
}

// The staples a week shows as at home.
export function staplesHad(week: string): Set<number> {
  return new Set((getDb().prepare("SELECT staple_id FROM staple_have WHERE week = ?").all(week) as { staple_id: number }[]).map((r) => r.staple_id));
}

// Staples with an open shopping item: one added for it, or one of the same name.
export function staplesOnList(): Set<number> {
  const rows = getDb()
    .prepare(
      `SELECT s.id FROM staples s WHERE EXISTS (
         SELECT 1 FROM shopping_items i LEFT JOIN staple_added a ON a.item_id = i.id
         WHERE i.cleared = 0 AND i.done_at IS NULL AND (a.staple_id = s.id OR i.name = s.name COLLATE NOCASE)
       )`,
    )
    .all() as { id: number }[];
  return new Set(rows.map((r) => r.id));
}

// Puts a kept staple on the shopping list (what to buy as the amount) and records it as checked this week. The aisle
// comes from the list's own lookup, as for anything typed in.
export function addStapleToList(id: number, { now = new Date(), lookUp = false } = {}): ShoppingItem {
  const staple = getStaple(id);
  if (!staple || staple.status !== "kept") throw new Error("No kept staple with that id.");
  const item = addItem({ name: staple.name, qty: staple.buy, meals: ["Staple"] }, { lookUp, now });
  getDb()
    .prepare("INSERT INTO staple_added (item_id, staple_id, week) VALUES (?, ?, ?)")
    .run(item.id, id, dayString(sundayOf(now)));
  getDb().prepare("UPDATE staples SET rarely_from = NULL WHERE id = ?").run(id);
  return item;
}

// Checks a usual-week PUT for a staple: {"week": "YYYY-MM-DD", "stapleId": 3, "have": true} or {"stapleId": 3, "checkEvery": 4}.
export function parseStapleTick(input: Record<string, unknown>): { week: string; stapleId: number; have: boolean } | { stapleId: number; checkEvery: number } | { error: string } {
  const { week, stapleId, have, checkEvery } = input;
  if (!Number.isInteger(stapleId) || (stapleId as number) < 1) return { error: "stapleId must be a staple's id." };
  if (checkEvery !== undefined) {
    if (!Number.isInteger(checkEvery) || (checkEvery as number) < 1 || (checkEvery as number) > 52) return { error: "checkEvery must be a whole number of weeks, 1 to 52." };
    return { stapleId: stapleId as number, checkEvery: checkEvery as number };
  }
  if (typeof week !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(week)) return { error: "week must be the week's Sunday, as YYYY-MM-DD." };
  if (typeof have !== "boolean") return { error: "have must be true or false." };
  return { week, stapleId: stapleId as number, have };
}
