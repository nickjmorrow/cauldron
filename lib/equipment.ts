// Kitchen tools: what prep and the day's cooking use (a sheet pan, a thermometer), each with the product owned when
// it's known and whether it's owned at all. Components and meals name the tools they use (component_tools,
// meal_tools); the prep guide (lib/prep-guide.ts) shows them and flags the ones not owned.
import { getDb } from "./db.ts";

const MAX_NAME = 100;
const MAX_TEXT = 300;
const MAX_ID = 2 ** 31;

export type Tool = { id: number; name: string; product: string; owned: boolean; note: string };
export type ToolInput = { name: string; product: string; owned: boolean; note: string };
// How a component or meal lists a tool: enough to show it without the whole list.
export type ToolRef = { id: number; name: string; owned: boolean };

type Row = { id: number; name: string; product: string; owned: number; note: string };
const fromRow = (r: Row): Tool => ({ id: r.id, name: r.name, product: r.product, owned: r.owned === 1, note: r.note });

export function listTools(): Tool[] {
  return (getDb().prepare("SELECT id, name, product, owned, note FROM equipment ORDER BY position, name COLLATE NOCASE").all() as Row[]).map(fromRow);
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
export const isToolId = (x: unknown): x is number => Number.isInteger(x) && (x as number) > 0 && (x as number) < MAX_ID;

// Checks a tool that came from outside. Returns it cleaned, or what was wrong.
export function parseTool(input: unknown): ToolInput | { error: string } {
  if (!isObject(input)) return { error: "Send a JSON object." };
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (!name) return { error: "A tool needs a name." };
  if (name.length > MAX_NAME) return { error: `name is longer than ${MAX_NAME} characters.` };
  const text = (key: string) => {
    const v = input[key] ?? "";
    return typeof v === "string" && v.length <= MAX_TEXT ? v.trim() : null;
  };
  const product = text("product");
  const note = text("note");
  if (product === null) return { error: `product must be text of at most ${MAX_TEXT} characters.` };
  if (note === null) return { error: `note must be text of at most ${MAX_TEXT} characters.` };
  const owned = input.owned ?? true;
  if (typeof owned !== "boolean") return { error: "owned must be true or false." };
  return { name, product, owned, note };
}

// Adds a tool, or changes the one with this id. Returns its id.
export function saveTool(input: ToolInput, id?: number): number {
  const db = getDb();
  const clash = db.prepare("SELECT id FROM equipment WHERE name = ? COLLATE NOCASE").get(input.name) as { id: number } | undefined;
  if (clash && clash.id !== id) throw new Error(`There's already a tool called ${input.name}.`);
  if (id === undefined) {
    const position = (db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS p FROM equipment").get() as { p: number }).p;
    return Number(
      db.prepare("INSERT INTO equipment (name, product, owned, note, position) VALUES (?, ?, ?, ?, ?)").run(input.name, input.product, input.owned ? 1 : 0, input.note, position)
        .lastInsertRowid,
    );
  }
  const changed = db
    .prepare("UPDATE equipment SET name = ?, product = ?, owned = ?, note = ? WHERE id = ?")
    .run(input.name, input.product, input.owned ? 1 : 0, input.note, id).changes;
  if (!changed) throw new Error("No tool with that id.");
  return id;
}

export function removeTool(id: number): boolean {
  return getDb().prepare("DELETE FROM equipment WHERE id = ?").run(id).changes > 0;
}

// Checks a list of tool ids from outside: each must be a tool that exists, none twice.
export function checkToolIds(ids: unknown): number[] | { error: string } {
  if (!Array.isArray(ids) || ids.length > 30 || !ids.every(isToolId)) return { error: "toolIds must be a list of at most 30 tool ids." };
  if (new Set(ids).size !== ids.length) return { error: "A tool is listed twice." };
  const db = getDb();
  for (const id of ids) if (!db.prepare("SELECT 1 FROM equipment WHERE id = ?").get(id)) return { error: `No tool with id ${id}.` };
  return ids;
}

// The tools a component or a meal uses, in the list's order.
export function toolsOf(table: "component_tools" | "meal_tools", ownerId: number): ToolRef[] {
  const column = table === "component_tools" ? "component_id" : "meal_id";
  return (
    getDb()
      .prepare(`SELECT e.id, e.name, e.owned FROM ${table} t JOIN equipment e ON e.id = t.equipment_id WHERE t.${column} = ? ORDER BY e.position, e.name COLLATE NOCASE`)
      .all(ownerId) as { id: number; name: string; owned: number }[]
  ).map((r) => ({ id: r.id, name: r.name, owned: r.owned === 1 }));
}

// Replaces the tools a component or a meal uses. Call inside the caller's transaction.
export function setToolsOf(table: "component_tools" | "meal_tools", ownerId: number, ids: number[]): void {
  const column = table === "component_tools" ? "component_id" : "meal_id";
  const db = getDb();
  db.prepare(`DELETE FROM ${table} WHERE ${column} = ?`).run(ownerId);
  for (const id of ids) db.prepare(`INSERT INTO ${table} (${column}, equipment_id) VALUES (?, ?)`).run(ownerId, id);
}
