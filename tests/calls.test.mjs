import assert from "node:assert/strict";
import { test } from "node:test";
import { addCall, callConnected, callTime, canTakeAnotherCall, holdForCall, openCalls, phoneCallChanged, removeCall, setHold, swapCalls } from "../src/calls.ts";

function fake(name, connected = true) {
  let held = false;
  return { name, roomId: name, video: false, connected, since() { return this.connected ? 1 : null; }, live: () => true, held: () => held, hold: async (on) => { held = on; }, raise() {}, end() {}, refresh() {} };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
const clear = () => { for (const call of [...openCalls()]) removeCall(call); };

test("call time reads like a phone", () => {
  assert.equal(callTime(0), "0:00");
  assert.equal(callTime(65_900), "1:05");
  assert.equal(callTime(3_725_000), "1:02:05");
});

test("a held call resumes when the other call ends", async () => {
  const a = fake("a"), b = fake("b");
  addCall(a); assert.equal(canTakeAnotherCall(), true);
  addCall(b); assert.equal(canTakeAnotherCall(), false);
  await holdForCall(a); assert.equal(a.held(), true);
  await swapCalls(b); assert.deepEqual([a.held(), b.held()], [false, true]);
  removeCall(a); await settle(); assert.equal(b.held(), false);
  clear();
});

test("declining a second call never resumes one held by hand", async () => {
  const a = fake("a"), b = fake("b", false);
  addCall(a); await setHold(a, true);
  addCall(b); removeCall(b); await settle();
  assert.equal(a.held(), true);
  clear();
});

test("a phone call holds and then resumes only the live call", async () => {
  const a = fake("a"), b = fake("b");
  addCall(a); addCall(b); await holdForCall(a);
  await phoneCallChanged(true); assert.deepEqual([a.held(), b.held()], [true, true]);
  await phoneCallChanged(false); assert.deepEqual([a.held(), b.held()], [true, false]);
  clear();
});

test("ending the live call during a phone call resumes the other one afterwards", async () => {
  const a = fake("a"), b = fake("b");
  addCall(a); addCall(b); await holdForCall(a);
  await phoneCallChanged(true); removeCall(b); await settle();
  assert.equal(a.held(), true);
  await phoneCallChanged(false); assert.equal(a.held(), false);
  clear();
});

test("a call that connects during a phone call starts on hold", async () => {
  const a = fake("a", false);
  addCall(a); await phoneCallChanged(true); assert.equal(a.held(), false);
  a.connected = true; callConnected(); await settle();
  assert.equal(a.held(), true);
  await phoneCallChanged(false); assert.equal(a.held(), false);
  clear();
});

test("a second phone call while resuming does not strand the other held call", async () => {
  const a = fake("a"), b = fake("b", false);
  addCall(a); addCall(b); await phoneCallChanged(true);
  b.connected = true; callConnected(); await settle();
  const hold = a.hold;
  a.hold = async (on) => { await settle(); await hold(on); };
  const resuming = phoneCallChanged(false); await phoneCallChanged(true); await resuming; await settle();
  assert.deepEqual([a.held(), b.held()], [true, true]);
  await phoneCallChanged(false); assert.deepEqual([a.held(), b.held()], [false, true]);
  removeCall(a); await settle(); assert.equal(b.held(), false);
  clear();
});

test("a held call cannot be resumed by hand during a phone call", async () => {
  const a = fake("a");
  addCall(a); await phoneCallChanged(true);
  await assert.rejects(setHold(a, false)); assert.equal(a.held(), true);
  await phoneCallChanged(false); assert.equal(a.held(), false);
  clear();
});
