// Which of the six reason colours (1 to 6) a reason's tag is drawn in: a stable hash of its name, the same one the
// apps use (ReasonColor in apple/Shared/Reasons.swift), so a reason has one colour on every client.
export function reasonColor(reason: string): number {
  let hash = 5381;
  for (const byte of new TextEncoder().encode(reason.toLowerCase())) hash = (Math.imul(hash, 33) + byte) >>> 0;
  return (hash % 6) + 1;
}
