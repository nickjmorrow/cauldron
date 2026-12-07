// Undo and redo for every change, from any client (lib/undo.test.ts).
//
// A change runs inside `undoable`, which tags it with a key. While it runs, temporary triggers on every table copy each
// row it inserts, updates or deletes into a scratch table (as JSON, keyed by rowid); afterwards the rows are folded into
// one journal entry in undo_log: for each row touched, how it was before and after. Undoing puts every row back as it
// was before, but only if each still looks exactly as the change left it: if anything was changed since (on another
// device, by Claude, by a later change) it refuses rather than overwrite that. It also refuses if putting the rows
// back would touch any other row (a cascade: a freezer batch that thaw steps have since drawn from, say) or break a
// reference. Redo is the same in the other direction. Background work a change starts (aisle lookups, product photos)
// runs outside the key, so it isn't part of the change, and the columns it fills are not compared.
//
// Clients: the web keeps a per-browser stack on the server (a cookie names the browser; ⌘Z undoes its latest entry).
// The native apps send their own key with each change (header Cauldron-Undo) and register it with the window's undo
// manager, so the Edit menu names each step; they undo by key (POST /api/undo).
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { getDb, PHOTOS_DIR } from "./db.ts";

const scope = new AsyncLocalStorage<{ key: string }>();
// Tables that are not his data (or are this journal).
const SKIP = new Set(["migrations", "usda_cache", "undo_log"]);
// Filled in by background work after a change, so a later fill isn't "changed since", and undo leaves them as they are.
const FILLED_LATER: Record<string, string[]> = { shopping_items: ["aisle", "aisle_from", "lookup", "photo_type", "photo_at"] };
// How long entries are kept.
const KEEP_DAYS = 14;

type Row = Record<string, unknown>;
type Touched = { t: string; rid: number; before: Row | null; after: Row | null };
export type UndoEntry = { key: string; label: string };
export type UndoResult = { label: string } | { error: string; status: number };

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

function columns(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${quote(table)})`).all() as { name: string }[]).map((c) => c.name);
}

function json(table: string, cols: string[], alias: string): string {
  return `json_object(${cols.map((c) => `'${c.replaceAll("'", "''")}', ${alias}.${quote(c)}`).join(", ")})`;
}

// Called once per connection, after the schema and migrations (lib/db.ts).
export function installUndo(db: DatabaseSync): void {
  db.function("undo_key", { deterministic: false }, () => scope.getStore()?.key ?? null);
  db.exec("CREATE TEMP TABLE IF NOT EXISTS undo_capture (seq INTEGER PRIMARY KEY, k TEXT NOT NULL, t TEXT NOT NULL, rid INTEGER NOT NULL, old TEXT, new TEXT)");
  const tables = (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((r) => r.name);
  for (const table of tables) {
    if (SKIP.has(table)) continue;
    const cols = columns(db, table);
    const t = table.replaceAll("'", "''");
    const on = `ON main.${quote(table)} WHEN undo_key() IS NOT NULL BEGIN INSERT INTO temp.undo_capture (k, t, rid, old, new) VALUES (undo_key(), '${t}'`;
    db.exec(`DROP TRIGGER IF EXISTS temp.${quote(`undo_ins_${table}`)}; DROP TRIGGER IF EXISTS temp.${quote(`undo_upd_${table}`)}; DROP TRIGGER IF EXISTS temp.${quote(`undo_del_${table}`)};
      CREATE TEMP TRIGGER ${quote(`undo_ins_${table}`)} AFTER INSERT ${on}, NEW.rowid, NULL, ${json(table, cols, "NEW")}); END;
      CREATE TEMP TRIGGER ${quote(`undo_upd_${table}`)} AFTER UPDATE ${on}, NEW.rowid, ${json(table, cols, "OLD")}, ${json(table, cols, "NEW")}); END;
      CREATE TEMP TRIGGER ${quote(`undo_del_${table}`)} AFTER DELETE ${on}, OLD.rowid, ${json(table, cols, "OLD")}, NULL); END;`);
  }
}

// Runs work that a change starts but that isn't part of it (a lookup that finishes later), outside its key.
export function outsideUndo<T>(fn: () => T): T {
  return scope.exit(fn);
}

// Takes what was captured under a key out of the scratch table, one entry per row: as it was first, as it ended.
function takeCaptured(key: string): Touched[] {
  const db = getDb();
  const rows = db.prepare("SELECT t, rid, old, new FROM temp.undo_capture WHERE k = ? ORDER BY seq").all(key) as {
    t: string;
    rid: number;
    old: string | null;
    new: string | null;
  }[];
  db.prepare("DELETE FROM temp.undo_capture WHERE k = ?").run(key);
  const byRow = new Map<string, Touched>();
  for (const r of rows) {
    const id = `${r.t}\u0000${r.rid}`;
    const seen = byRow.get(id);
    const after = r.new === null ? null : (JSON.parse(r.new) as Row);
    if (seen) seen.after = after;
    else byRow.set(id, { t: r.t, rid: r.rid, before: r.old === null ? null : (JSON.parse(r.old) as Row), after });
  }
  return [...byRow.values()].filter((row) => !same(row.t, row.before, row.after, false));
}

function same(table: string, a: Row | null, b: Row | null, ignoreFilled = true): boolean {
  if (a === null || b === null) return a === b;
  const skip = ignoreFilled ? (FILLED_LATER[table] ?? []) : [];
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) if (!skip.includes(k) && a[k] !== b[k]) return false;
  return true;
}

// Runs one change and keeps it in the journal so it can be undone. fn may be async; only writes made under its own
// async context are counted, so other requests running at the same time are not mixed in.
export async function undoable<T>(who: { key?: string; client?: string; label?: string }, fn: () => T | Promise<T>): Promise<{ value: T; undo: UndoEntry | null }> {
  // Inside another change (one action calling another), it's part of that one.
  if (scope.getStore()) return { value: await fn(), undo: null };
  const key = who.key || randomUUID();
  try {
    const value = await scope.run({ key }, fn);
    return { value, undo: record(key, who.client ?? "", who.label) };
  } catch (e) {
    // Kept even when the change failed half way, so what it did write can still be taken back.
    record(key, who.client ?? "", who.label);
    throw e;
  }
}

function record(key: string, client: string, label?: string): UndoEntry | null {
  const rows = takeCaptured(key);
  if (!rows.length) return null;
  const db = getDb();
  const name = label ?? describe(rows);
  const now = new Date().toISOString();
  // A new change ends what this client could redo, as in any editor.
  db.prepare("DELETE FROM undo_log WHERE client = ? AND state = 'undone'").run(client);
  db.prepare("DELETE FROM undo_log WHERE at < ?").run(new Date(Date.now() - KEEP_DAYS * 86400000).toISOString());
  const added = db.prepare("INSERT OR IGNORE INTO undo_log (key, client, label, at, rows) VALUES (?, ?, ?, ?, ?)").run(key, client, name, now, JSON.stringify(rows));
  return added.changes ? { key, label: name } : null;
}

// The newest change this client can undo (or redo), for ⌘Z on the web.
export function latest(client: string, redo = false): string | null {
  const row = redo
    ? db1("SELECT key FROM undo_log WHERE client = ? AND state = 'undone' ORDER BY undone_at DESC, rowid DESC LIMIT 1", client)
    : db1("SELECT key FROM undo_log WHERE client = ? AND state = 'done' ORDER BY rowid DESC LIMIT 1", client);
  return row?.key ?? null;
}

const db1 = (sql: string, ...args: (string | number)[]) =>
  getDb()
    .prepare(sql)
    .get(...args) as { key: string } | undefined;

function current(table: string, rid: number): Row | null {
  const db = getDb();
  const row = db.prepare(`SELECT ${json(table, columns(db, table), quote(table))} AS j FROM main.${quote(table)} WHERE rowid = ?`).get(rid) as { j: string } | undefined;
  return row ? (JSON.parse(row.j) as Row) : null;
}

// The rowid alias (an INTEGER PRIMARY KEY), which is set through rowid rather than by name.
function rowidAlias(table: string): string | null {
  const cols = getDb()
    .prepare(`PRAGMA table_info(${quote(table)})`)
    .all() as { name: string; type: string; pk: number }[];
  const pk = cols.filter((c) => c.pk > 0);
  return pk.length === 1 && pk[0].type.toUpperCase() === "INTEGER" ? pk[0].name : null;
}

class Refusal extends Error {}

// Takes a change back (or, with redo, makes it again). Refuses, changing nothing, if its rows were changed since.
export function undo(key: string, redo = false): UndoResult {
  const db = getDb();
  const entry = db.prepare("SELECT label, rows, state FROM undo_log WHERE key = ?").get(key) as { label: string; rows: string; state: string } | undefined;
  if (!entry) return { error: "Nothing to undo: that change isn't in the history (it was never saved, or is over two weeks old).", status: 404 };
  if (redo ? entry.state !== "undone" : entry.state !== "done")
    return { error: redo ? `“${entry.label}” isn't undone, so there's nothing to redo.` : `“${entry.label}” was already undone.`, status: 409 };
  const rows = JSON.parse(entry.rows) as Touched[];
  const from = (r: Touched) => (redo ? r.before : r.after);
  const to = (r: Touched) => (redo ? r.after : r.before);
  const order = redo ? rows : [...rows].reverse();
  const mine = new Set(rows.map((r) => `${r.t}\u0000${r.rid}`));
  const scratch = `undo:${randomUUID()}`;
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec("PRAGMA defer_foreign_keys = ON");
    for (const r of rows) {
      if (!same(r.t, current(r.t, r.rid), from(r))) throw new Refusal(`Can't ${redo ? "redo" : "undo"} “${entry.label}”: it was changed since.`);
    }
    scope.run({ key: scratch }, () => {
      for (const r of order) {
        const want = to(r);
        const now = current(r.t, r.rid);
        if (!want) {
          db.prepare(`DELETE FROM main.${quote(r.t)} WHERE rowid = ?`).run(r.rid);
          continue;
        }
        const alias = rowidAlias(r.t);
        const keep = FILLED_LATER[r.t] ?? [];
        if (!now) {
          const cols = Object.keys(want).filter((c) => c !== alias);
          db.prepare(`INSERT INTO main.${quote(r.t)} (rowid${cols.map((c) => `, ${quote(c)}`).join("")}) VALUES (?${cols.map(() => ", ?").join("")})`).run(
            r.rid,
            ...cols.map((c) => want[c] as never),
          );
        } else {
          // A column background work fills keeps its newer value unless the change itself set it.
          const cols = Object.keys(want).filter((c) => c !== alias && !(keep.includes(c) && r.before?.[c] === r.after?.[c]));
          if (cols.length)
            db.prepare(`UPDATE main.${quote(r.t)} SET ${cols.map((c) => `${quote(c)} = ?`).join(", ")} WHERE rowid = ?`).run(...cols.map((c) => want[c] as never), r.rid);
        }
      }
    });
    const touched = takeCaptured(scratch);
    if (touched.some((t) => !mine.has(`${t.t}\u0000${t.rid}`)) || rows.some((r) => !same(r.t, current(r.t, r.rid), to(r))))
      throw new Refusal(`Can't ${redo ? "redo" : "undo"} “${entry.label}”: other things now depend on it.`);
    db.exec("COMMIT");
  } catch (e) {
    takeCaptured(scratch);
    if (db.isTransaction) db.exec("ROLLBACK");
    if (e instanceof Refusal) return { error: e.message, status: 409 };
    if (/constraint/i.test((e as Error).message))
      return { error: `Can't ${redo ? "redo" : "undo"} “${entry.label}”: something it needs was changed or removed since.`, status: 409 };
    throw e;
  }
  db.prepare("UPDATE undo_log SET state = ?, undone_at = ? WHERE key = ?").run(redo ? "done" : "undone", redo ? null : new Date().toISOString(), key);
  movePhotos(rows, from, to);
  return { label: entry.label };
}

// A removed item's photo is kept beside the others (as "<id>.removed"), so undoing the removal brings it back.
function movePhotos(rows: Touched[], from: (r: Touched) => Row | null, to: (r: Touched) => Row | null): void {
  for (const r of rows) {
    if (r.t !== "shopping_items") continue;
    const photo = join(PHOTOS_DIR, String(r.rid));
    const removed = `${photo}.removed`;
    if (!to(r) && from(r) && existsSync(photo)) renameSync(photo, removed);
    if (to(r) && !from(r) && existsSync(removed)) renameSync(removed, photo);
  }
}

// What a change was, for the web's "Undid …" note and the history (the native apps name their own steps).
export function describe(rows: Touched[]): string {
  const db = getDb();
  const name = (r: Touched) => String((r.after ?? r.before)?.name ?? "");
  const nameOf = (table: string, id: unknown) => (db.prepare(`SELECT name FROM ${table} WHERE id = ?`).get(id as number) as { name: string } | undefined)?.name ?? "item";
  const items = rows.filter((r) => r.t === "shopping_items");
  if (items.length > 1) {
    if (items.every((r) => !r.before)) return `Add ${items.length} items`;
    if (items.every((r) => !r.after)) return `Remove ${items.length} items`;
    if (items.every((r) => r.before?.cleared === 0 && r.after?.cleared === 1)) return "Clear checked-off items";
  }
  if (items.length === 1) {
    const [r] = items;
    if (!r.before) return `Add ${name(r)}`;
    if (!r.after) return `Remove ${name(r)}`;
    if (!r.before.done_at && r.after.done_at) return `Check off ${name(r)}`;
    if (r.before.done_at && !r.after.done_at) return `Uncheck ${name(r)}`;
    return `Change ${name(r)}`;
  }
  const have = rows.filter((r) => r.t === "usual_have" || r.t === "staple_have");
  if (have.length > 1) return have.every((r) => !r.before) ? `Have ${have.length} items` : `Not at home: ${have.length} items`;
  if (have.length === 1) {
    const row = (have[0].after ?? have[0].before) as Row;
    const what = have[0].t === "usual_have" ? nameOf("ingredients", row.ingredient_id) : nameOf("staples", row.staple_id);
    return have[0].after ? `Have ${what}` : `Not at home: ${what}`;
  }
  const every = rows.find((r) => (r.t === "ingredients" || r.t === "staples") && r.before && r.after && r.before.check_every_weeks !== r.after.check_every_weeks);
  if (every) return Number(every.after?.check_every_weeks) > 1 ? `Rarely runs out: ${name(every)}` : `Every week: ${name(every)}`;
  const staple = rows.find((r) => r.t === "staples");
  if (staple) {
    if (!staple.before) return `Add staple ${name(staple)}`;
    if (!staple.after) return `Remove staple ${name(staple)}`;
    if (staple.before.status !== staple.after?.status)
      return `${staple.after?.status === "kept" ? "Keep" : staple.after?.status === "dropped" ? "Drop" : "Suggest"} ${name(staple)}`;
    return `Edit staple ${name(staple)}`;
  }
  const prep = rows.filter((r) => r.t === "prep_done");
  if (prep.length) return prep.some((r) => r.after) ? "Tick prep step" : "Untick prep step";
  const supplement = rows.find((r) => r.t === "supplements");
  if (supplement) return `${!supplement.before ? "Add" : !supplement.after ? "Remove" : "Change"} ${name(supplement)}`;
  const named = rows.find((r) => name(r));
  return named ? `Change ${name(named)}` : "Change";
}

// Wraps an API route so each change it makes is recorded. The app's key comes in the Cauldron-Undo header (one it
// made, so it can queue an undo before the change has even reached the server); the answer carries the key and the
// step's name back in Cauldron-Undo and Cauldron-Undo-Label (URI-encoded).
export function undoableRoute<C>(handler: (request: Request, context: C) => Promise<Response>): (request: Request, context: C) => Promise<Response> {
  return async (request, context) => {
    const key = request.headers.get("cauldron-undo") ?? undefined;
    const client = request.headers.get("cauldron-client") ?? "";
    const { value, undo: entry } = await undoable({ key, client }, () => handler(request, context));
    if (!entry) return value;
    const headers = new Headers(value.headers);
    headers.set("Cauldron-Undo", entry.key);
    headers.set("Cauldron-Undo-Label", encodeURIComponent(entry.label));
    return new Response(value.body, { status: value.status, statusText: value.statusText, headers });
  };
}

// The web's name for one browser, so ⌘Z there takes back that browser's own changes.
export const UNDO_COOKIE = "cauldron_client";

// The key of the change running now, for an action that offers its own Undo (the weekly check's bulk answers).
export function currentUndoKey(): string | null {
  return scope.getStore()?.key ?? null;
}
