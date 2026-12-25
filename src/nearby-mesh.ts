// Decides what happens to each packet from a nearby phone: show it, pass it on, or drop it.
import { open, packetMemory, passOn, wellFormed, type EmergencyMessage, type EmergencyRoom } from "./emergency.ts";

/** Allows `max` in each `windowMs`. */
export function limiter(max: number, windowMs: number): (now?: number) => boolean {
  let start = -Infinity;
  let used = 0;
  return (now = Date.now()) => {
    if (now - start >= windowMs) { start = now; used = 0; }
    return ++used <= max;
  };
}

const carryMs = 24 * 60 * 60_000;
const maxCarried = 100;
type Carried = { packet: Uint8Array; since: number }[];

export function mesh(deps: { rooms: () => Promise<EmergencyRoom[]>; send: (packet: Uint8Array) => void; show: (message: EmergencyMessage) => void }) {
  const any = limiter(300, 10_000);
  const unreadable = limiter(40, 10_000);
  let memory = packetMemory();
  // Counts sign-ins, so a packet opened for one account is never shown to the next.
  let account = 0;
  // Kept apart, so a flood of junk cannot push out this phone's own chats.
  const ours: Carried = [];
  const others: Carried = [];
  const carry = (list: Carried, packet: Uint8Array, now: number) => {
    list.push({ packet, since: now });
    if (list.length > maxCarried) list.shift();
    deps.send(packet);
  };
  return {
    /** For messages this phone already had before it was restarted. */
    known: (id: string): void => memory.add(id),
    async receive(packet: Uint8Array, now = Date.now()): Promise<void> {
      if (!any(now) || !wellFormed(packet) || !memory.first(packet)) return;
      const mine = account;
      const message = await open(packet, await deps.rooms(), now);
      if (mine !== account) return;
      if (message) deps.show(message);
      // A packet this phone cannot read may be for other people, or junk: only a few are passed on.
      else if (!unreadable(now)) return;
      const next = passOn(packet);
      if (next) carry(message ? ours : others, next, now);
    },
    /** Tries the packets of others again after a new key came in. */
    async reread(now = Date.now()): Promise<void> {
      const mine = account;
      const rooms = await deps.rooms();
      for (const item of [...others]) {
        const message = await open(item.packet, rooms, now);
        if (mine !== account) return;
        const at = message ? others.indexOf(item) : -1;
        if (!message || at < 0) continue;
        ours.push(...others.splice(at, 1));
        if (ours.length > maxCarried) ours.shift();
        deps.show(message);
      }
    },
    /** Another account: nothing of the last one is kept or passed on. */
    reset(): void {
      account++;
      memory = packetMemory();
      ours.length = others.length = 0;
    },
    /** A message written on this phone. */
    post(packet: Uint8Array, now = Date.now()): void {
      memory.first(packet);
      carry(ours, packet, now);
    },
    /** Sends everything still worth passing on, for a phone that has just come close. */
    offer(now = Date.now()): void {
      for (const list of [ours, others]) {
        list.splice(0, list.length, ...list.filter((item) => now - item.since < carryMs));
        for (const item of list) deps.send(item.packet);
      }
    },
  };
}
