// Keeps track of open calls: one can be live while another waits on hold.

export type LiveCall = {
  name: string;
  roomId: string;
  video: boolean;
  /** When the call connected, or null before that. */
  since(): number | null;
  /** Whether the microphone is in use. */
  live(): boolean;
  held(): boolean;
  hold(on: boolean): Promise<void>;
  /** Brings this call's window to the front. */
  raise(): void;
  end(): void;
  refresh(): void;
};

export const maxOpenCalls = 2;
const calls: LiveCall[] = [];
const pausedForCall = new Set<LiveCall>();
const pausedByPhone = new Set<LiveCall>();
let phoneBusy = false;
let listener: (calls: readonly LiveCall[]) => void = () => {};

export function callTime(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const two = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return hours ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

export function openCalls(): readonly LiveCall[] { return calls; }
export function otherCall(call: LiveCall): LiveCall | undefined { return calls.find((item) => item !== call); }
export function onCallsChanged(handle: (calls: readonly LiveCall[]) => void): void { listener = handle; }

/** A second call can ring only while the first is connected. */
export function canTakeAnotherCall(): boolean {
  return calls.length < maxOpenCalls && calls.every((call) => call.since() !== null);
}

export function callsChanged(): void {
  for (const call of [...calls]) call.refresh();
  listener(calls);
}

export function addCall(call: LiveCall): void {
  calls.push(call);
  callsChanged();
}

/** Puts a call on hold for another one; it resumes when the other ends. */
export async function holdForCall(call: LiveCall): Promise<void> {
  if (call.held()) return;
  // Marked first, so the call still resumes if the other one ends meanwhile.
  pausedForCall.add(call);
  try { await call.hold(true); } catch (error) { pausedForCall.delete(call); throw error; }
  if (!otherCall(call) && pausedForCall.has(call)) {
    if (phoneBusy) { pausedForCall.delete(call); pausedByPhone.add(call); }
    else await setHold(call, false);
  }
  callsChanged();
}

export async function setHold(call: LiveCall, on: boolean): Promise<void> {
  // Resuming now would let the call hear the phone call.
  if (!on && phoneBusy) throw new Error("finish the phone call first");
  if (!on) for (const other of [...calls]) if (other !== call && other.since() !== null) await holdForCall(other);
  pausedForCall.delete(call);
  pausedByPhone.delete(call);
  if (!on) call.raise();
  await call.hold(on);
  callsChanged();
}

export async function swapCalls(call: LiveCall): Promise<void> {
  const other = otherCall(call);
  if (other?.since() != null) await setHold(other, false);
}

export function removeCall(call: LiveCall): void {
  const index = calls.indexOf(call);
  if (index < 0) return;
  calls.splice(index, 1);
  pausedByPhone.delete(call);
  pausedForCall.delete(call);
  const waiting = calls.find((item) => pausedForCall.has(item) && item.held());
  if (waiting && phoneBusy) { pausedForCall.delete(waiting); pausedByPhone.add(waiting); }
  else if (waiting) void setHold(waiting, false).catch(() => callsChanged());
  callsChanged();
}

/** Call once connected: a call that connects during a phone call starts on hold. */
export function callConnected(): void {
  if (phoneBusy) void pauseForPhone();
  else callsChanged();
}

async function pauseForPhone(): Promise<void> {
  for (const call of [...calls]) {
    if (call.since() === null || call.held()) continue;
    pausedByPhone.add(call);
    await call.hold(true).catch(() => {});
  }
  if (!phoneBusy) await resumeAfterPhone();
  callsChanged();
}

/** A normal phone call holds the live call, which resumes afterwards. */
export async function phoneCallChanged(busy: boolean): Promise<void> {
  if (busy === phoneBusy) return;
  phoneBusy = busy;
  if (busy) { await pauseForPhone(); return; }
  await resumeAfterPhone();
  callsChanged();
}

async function resumeAfterPhone(): Promise<void> {
  const paused = [...pausedByPhone].filter((call) => calls.includes(call) && call.held());
  for (const call of paused) pausedByPhone.delete(call);
  if (!paused[0]) return;
  await setHold(paused[0], false).catch(() => {});
  // Only one call can be live; another resumes when that one ends.
  for (const call of paused.slice(1)) if (call.held()) pausedForCall.add(call);
  // Another phone call may have started meanwhile.
  if (phoneBusy) await pauseForPhone();
}
