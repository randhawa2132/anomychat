// Invite links. A link only lets someone ask to join: a room admin still has to approve.
export type JoinLink = { roomId: string; name: string };

/** The room is after the #, which browsers never send to a server. */
export function joinLink(server: string, roomId: string, name: string): string {
  return `${new URL("/", server).href}#${new URLSearchParams({ join: roomId, name: name.slice(0, 80) })}`;
}

export function readJoinLink(text: string): JoinLink | null {
  const link = text.trim();
  const at = link.indexOf("#");
  if (at < 0) return null;
  const values = new URLSearchParams(link.slice(at + 1));
  const roomId = values.get("join") ?? "";
  if (!/^![A-Za-z0-9._~:=-]{1,255}$/.test(roomId)) return null;
  return { roomId, name: (values.get("name") ?? "").replace(/\s+/g, " ").trim().slice(0, 80) };
}
