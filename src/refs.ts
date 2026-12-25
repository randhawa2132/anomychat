/** Room ID and event ID of an encrypted message. */
export type Ref = [roomId: string, eventId: string];
const most = 600;

/** Valid, unique references from untrusted data. */
export function cleanRefs(value: unknown): Ref[] {
  const seen = new Set<string>();
  const refs: Ref[] = [];
  for (const item of Array.isArray(value) ? value : []) {
    if (!Array.isArray(item) || typeof item[0] !== "string" || !item[0].startsWith("!") || typeof item[1] !== "string" || !item[1].startsWith("$") || seen.has(item[1])) continue;
    seen.add(item[1]);
    refs.push([item[0], item[1]]);
    if (refs.length === most) break;
  }
  return refs;
}

export function sameRefs(a: Ref[], b: Ref[]): boolean {
  const ids = new Set(b.map(([, id]) => id));
  return a.length === b.length && a.every(([, id]) => ids.has(id));
}
