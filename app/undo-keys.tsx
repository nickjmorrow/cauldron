"use client";
import { useEffect, useState, useTransition } from "react";
import { undoAction } from "./actions.ts";

// Other parts of the page (an Undo button in a note) send what went wrong here, to show it the same way.
export const UNDO_NOTE = "undo-note";
const COOKIE = "cauldron_client"; // lib/undo.ts UNDO_COOKIE

type Note = { text: string; redo: boolean } | null;

// ⌘Z (Ctrl+Z) takes back this browser's latest change on the server, ⇧⌘Z (Ctrl+Y) makes it again (lib/undo.ts),
// with a note saying what was undone, or why it couldn't be. Typing in a field keeps its own undo.
export function UndoKeys() {
  const [note, setNote] = useState<Note>(null);
  const [pending, start] = useTransition();

  const run = (redo: boolean) =>
    start(async () => {
      const result = await undoAction(null, redo);
      setNote("error" in result ? { text: result.error, redo: false } : { text: `${redo ? "Redid" : "Undid"}: ${result.label}`, redo: !redo });
    });

  useEffect(() => {
    if (!document.cookie.split("; ").some((c) => c.startsWith(`${COOKIE}=`))) document.cookie = `${COOKIE}=${crypto.randomUUID()}; path=/; max-age=31536000; samesite=lax`;
    // Text entry keeps its own undo; a checkbox, radio or button that has focus after a click does not.
    const typing = (t: EventTarget | null) =>
      t instanceof HTMLElement &&
      (t.isContentEditable || /^(TEXTAREA|SELECT)$/.test(t.tagName) || (t instanceof HTMLInputElement && !/^(checkbox|radio|button|submit|reset|range|color|file)$/.test(t.type)));
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.altKey || typing(e.target)) return;
      const key = e.key.toLowerCase();
      if (key !== "z" && !(key === "y" && e.ctrlKey)) return;
      e.preventDefault();
      run(e.shiftKey || key === "y");
    };
    const onNote = (e: Event) => setNote({ text: String((e as CustomEvent).detail), redo: false });
    window.addEventListener("keydown", onKey);
    window.addEventListener(UNDO_NOTE, onNote);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener(UNDO_NOTE, onNote);
    };
  });

  useEffect(() => {
    if (!note) return;
    const t = window.setTimeout(() => setNote(null), 6000);
    return () => clearTimeout(t);
  }, [note]);

  if (!note) return null;
  return (
    <p className="rarely-undo undo-note" role="status">
      {note.text}
      {note.redo && (
        <button type="button" className="link" disabled={pending} onClick={() => run(true)}>
          Redo
        </button>
      )}
    </p>
  );
}
