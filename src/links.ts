/** Splits text into plain strings and http(s) links, each shown as the address it really opens. */
export function linkParts(text: string): (string | { href: string })[] {
  const parts: (string | { href: string })[] = [];
  let last = 0;
  // \p{Cf} covers invisible and direction-changing characters.
  for (const match of text.matchAll(/\bhttps?:\/\/[^\s<>"'\p{Cf}]+/giu)) {
    const url = match[0].replace(/[.,!?:;)\]}]+$/, "");
    let href: string;
    try { href = new URL(url).href; } catch { continue; }
    const start = match.index ?? 0;
    if (start > last) parts.push(text.slice(last, start));
    parts.push({ href });
    last = start + url.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}
