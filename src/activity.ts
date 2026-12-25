// Works out what deserves attention: invitations, missed calls, unread rooms and screen captures.
import type { MatrixEvent, Room } from "matrix-js-sdk";

export type CallRecord = {
  /** The event that started it. */
  id: string;
  room: Room;
  at: number;
  video: boolean;
  outgoing: boolean;
  /** The other person. */
  personId: string;
  result: "answered" | "missed" | "declined" | "no-answer" | "ringing" | "failed";
  length?: number;
  /** Everyone who joined, for a group call. */
  people?: string[];
};
export type Unread = { room: Room; count: number; mentions: number; senders: string[]; at: number };
export type Capture = { room: Room; senderId: string; at: number; kind: unknown };

const ringMs = 60_000;
/** The hang-up reason of a call that was answered but never connected. */
export const notConnected = "not_connected";

export function isVideoOffer(event: MatrixEvent): boolean {
  const sdp = event.getOriginalContent().offer?.sdp;
  return typeof sdp === "string" && /^m=video\s+(?!0(?:\s|$))/m.test(sdp);
}

/** The one-to-one calls in a room, newest first. */
export function callLog(room: Room, ownId: string, since = 0, now = Date.now()): CallRecord[] {
  const events = room.getLiveTimeline().getEvents().filter((event) => event.isEncrypted() && event.getTs() > since);
  const first = new Map<string, MatrixEvent>();
  for (const event of events) {
    const key = `${event.getType()} ${event.getContent().call_id}`;
    if (!first.has(key)) first.set(key, event);
  }
  const find = (type: string, id: unknown) => first.get(`${type} ${id}`);
  return events.filter((event) => event.getType() === "m.call.invite").map((invite) => {
    const id = invite.getContent().call_id;
    const answer = find("m.call.answer", id);
    const reject = find("m.call.reject", id);
    const hangup = find("m.call.hangup", id);
    const outgoing = invite.getSender() === ownId;
    const personId = (outgoing ? room.getJoinedMembers().find((member) => member.userId !== ownId)?.userId : invite.getSender()) || "";
    const over = Boolean(reject || hangup) || now - invite.getTs() > ringMs;
    const result = answer && hangup?.getContent().reason === notConnected ? "failed" : answer ? "answered" : reject ? "declined" : !over ? "ringing" : outgoing ? "no-answer" : "missed";
    return { id: invite.getId() || "", room, at: invite.getTs(), video: isVideoOffer(invite), outgoing, personId, result, ...(result === "answered" && answer && hangup ? { length: hangup.getTs() - answer.getTs() } : {}) } satisfies CallRecord;
  }).reverse();
}

/** Group calls in a room, newest first, worked out from people joining and leaving. */
export function groupCallLog(room: Room, ownId: string, since = 0, now = Date.now()): CallRecord[] {
  const calls: CallRecord[] = [];
  // Who is in the call, and until when: an app that was closed abruptly never says it left.
  const inside = new Map<string, number>();
  let current: CallRecord | null = null;
  let lastAt = 0;
  const finish = (at: number) => {
    for (const [userId, until] of inside) if (until <= at) inside.delete(userId);
    if (!current || inside.size) return;
    const joined = current.people!.includes(ownId);
    current.result = !joined ? "missed" : current.people!.length > 1 ? "answered" : "no-answer";
    if (current.result === "answered") current.length = lastAt - current.at;
    current = null;
  };
  for (const event of room.getLiveTimeline().getEvents()) {
    if (event.getType() !== "org.matrix.msc3401.call.member") continue;
    const userId = event.getStateKey();
    if (!userId || userId !== event.getSender()) continue;
    finish(event.getTs());
    lastAt = event.getTs();
    const memberships = event.getContent()["m.calls"];
    const devices = (Array.isArray(memberships) ? memberships : []).flatMap((call) => Array.isArray(call?.["m.devices"]) ? call["m.devices"] : []);
    if (devices.length) {
      if (!current) {
        current = { id: event.getId() || "", room, at: event.getTs(), video: false, outgoing: userId === ownId, personId: userId, result: "ringing", people: [] };
        if (current.at > since) calls.push(current);
      }
      inside.set(userId, Math.max(...devices.map((device) => Number(device?.expires_ts) || event.getTs() + 3_600_000)));
      if (!current.people!.includes(userId)) current.people!.push(userId);
    } else inside.delete(userId);
    finish(event.getTs());
  }
  finish(now);
  return calls.reverse();
}

/** Repeated calls with the same outcome and direction become one entry, as phones show them. */
export function groupCalls(calls: CallRecord[]): CallRecord[][] {
  const groups: CallRecord[][] = [];
  for (const call of calls) {
    const last = groups.at(-1)?.[0];
    const same = last && last.room === call.room && last.outgoing === call.outgoing && last.result === call.result && Boolean(last.people) === Boolean(call.people) && last.personId === call.personId && new Date(last.at).toDateString() === new Date(call.at).toDateString();
    if (same) groups.at(-1)!.push(call); else groups.push([call]);
  }
  return groups;
}

export function dayName(at: number, now = Date.now()): string {
  const day = new Date(at).toDateString();
  if (day === new Date(now).toDateString()) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === yesterday.toDateString()) return "Yesterday";
  return new Date(at).toLocaleDateString([], { weekday: "long", day: "numeric", month: "long" });
}

/** Unread messages in one room as a single entry. Counts and senders only, never the text. */
export function unreadIn(room: Room, ownId: string, counts: (event: MatrixEvent) => boolean): Unread | null {
  const senders = new Set<string>();
  let count = 0;
  let mentions = 0;
  let at = 0;
  const events = room.getLiveTimeline().getEvents();
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    const id = event.getId();
    if (event.getSender() === ownId || (id && room.hasUserReadEvent(ownId, id))) break;
    if (event.getType() !== "m.room.message" || event.isRedacted() || !event.isEncrypted() || !counts(event)) continue;
    count++;
    at ||= event.getTs();
    if (event.getSender()) senders.add(event.getSender()!);
    const mentioned = event.getOriginalContent()["m.mentions"]?.user_ids;
    if (Array.isArray(mentioned) && mentioned.includes(ownId)) mentions++;
  }
  return count ? { room, count, mentions, senders: [...senders], at } : null;
}

export function timeAgo(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  if (minutes < 48 * 60) return "yesterday";
  return new Date(at).toLocaleDateString([], { day: "numeric", month: "short" });
}

/** One line for a membership change in a group, or null when nothing worth saying changed. `who` is the person it happened to. */
export function memberLine(by: string, who: string, self: boolean, now: unknown, before: unknown): string | null {
  if (now === "invite") return `${by} invited ${who}`;
  // A join after a join is only a changed profile.
  if (now === "join") return before === "join" ? null : `${by} joined`;
  if (now !== "leave" && now !== "ban") return null;
  if (self) return before === "invite" ? `${by} declined the invitation` : before === "join" ? `${by} left` : null;
  return before === "invite" ? `${by} cancelled the invitation for ${who}` : before === "knock" ? `${by} declined the request from ${who}` : before === "join" ? `${by} removed ${who}` : null;
}
