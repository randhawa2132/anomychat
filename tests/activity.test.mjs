import assert from "node:assert/strict";
import { test } from "node:test";
import { callLog, dayName, groupCallLog, groupCalls, timeAgo, unreadIn } from "../src/activity.ts";

let next = 0;
const event = (type, sender, at, content = {}, read = false) => ({ id: `$${next++}`, read, getId() { return this.id; }, getType: () => type, getSender: () => sender, getTs: () => at, getContent: () => content, getOriginalContent: () => content, isEncrypted: () => true, isRedacted: () => false });
const room = (events) => ({ getLiveTimeline: () => ({ getEvents: () => events }), getJoinedMembers: () => [{ userId: "@me" }, { userId: "@dave" }], hasUserReadEvent: (_user, id) => events.find((item) => item.id === id).read });
const now = 10_000_000;

test("calls are told apart: missed, answered, declined, unanswered and ringing", () => {
  const log = callLog(room([
    event("m.call.invite", "@dave", 1000, { call_id: "a" }), event("m.call.hangup", "@dave", 2000, { call_id: "a" }),
    event("m.call.invite", "@dave", 3000, { call_id: "b", offer: { sdp: "v=0\nm=video 9 X" } }), event("m.call.answer", "@me", 4000, { call_id: "b" }), event("m.call.hangup", "@me", 64_000, { call_id: "b" }),
    event("m.call.invite", "@dave", 65_000, { call_id: "c" }), event("m.call.reject", "@me", 66_000, { call_id: "c" }),
    event("m.call.invite", "@me", 70_000, { call_id: "d" }),
    event("m.call.invite", "@dave", 80_000, { call_id: "f" }), event("m.call.answer", "@me", 81_000, { call_id: "f" }), event("m.call.hangup", "@dave", 111_000, { call_id: "f", reason: "not_connected" }),
    event("m.call.invite", "@dave", now - 5000, { call_id: "e" }),
  ]), "@me", 0, now).reverse();
  assert.deepEqual(log.map((call) => call.result), ["missed", "answered", "declined", "no-answer", "failed", "ringing"]);
  assert.equal(log[4].length, undefined);
  assert.equal(log[1].length, 60_000);
  assert.equal(log[1].video, true);
  assert.equal(log[3].personId, "@dave");
});

test("unread messages become one entry that stops at the last read one", () => {
  const unread = unreadIn(room([
    event("m.room.message", "@dave", 1, {}, true), event("m.room.message", "@dave", 2), event("m.room.message", "@erin", 3, { "m.mentions": { user_ids: ["@me"] } }),
  ]), "@me", () => true);
  assert.deepEqual([unread.count, unread.mentions, unread.at, unread.senders], [2, 1, 3, ["@erin", "@dave"]]);
  assert.equal(unreadIn(room([event("m.room.message", "@me", 1)]), "@me", () => true), null);
});

test("times read naturally", () => {
  assert.equal(timeAgo(now - 5000, now), "now");
  assert.equal(timeAgo(now - 5 * 60_000, now), "5 min ago");
  assert.equal(timeAgo(now - 2 * 3_600_000, now), "2 h ago");
});

test("group calls are rebuilt from joins and leaves", () => {
  const member = (user, at, inCall) => ({ ...event("org.matrix.msc3401.call.member", user, at, { "m.calls": inCall ? [{ "m.devices": [{}] }] : [] }), getStateKey: () => user });
  const log = groupCallLog(room([
    member("@dave", 1000, true), member("@erin", 2000, true), member("@dave", 3000, false), member("@erin", 9000, false),
    member("@me", 20_000, true), member("@dave", 21_000, true), member("@dave", 50_000, false), member("@me", 80_000, false),
    member("@dave", 90_000, true),
  ]), "@me", 0, 100_000).reverse();
  assert.deepEqual(log.map((call) => [call.result, call.personId, call.people.length, call.length]), [["missed", "@dave", 2, undefined], ["answered", "@me", 2, 60_000], ["ringing", "@dave", 1, undefined]]);
});

test("repeated calls become one entry", () => {
  const one = {}; const call = (result, at) => ({ room: one, at, outgoing: false, result, personId: "@dave" });
  assert.deepEqual(groupCalls([call("missed", now), call("missed", now - 1000), call("answered", now - 2000), call("missed", now - 3000)]).map((group) => group.length), [2, 1, 1]);
  assert.equal(dayName(now, now), "Today");
});

test("a group call whose app was closed abruptly ends when its membership expires", () => {
  const event = (at, content) => ({ getType: () => "org.matrix.msc3401.call.member", getStateKey: () => "@bob:x", getSender: () => "@bob:x", getTs: () => at, getId: () => "$1", getContent: () => content });
  const room = { getLiveTimeline: () => ({ getEvents: () => [event(1000, { "m.calls": [{ "m.devices": [{ expires_ts: 5000 }] }] })] }) };
  assert.equal(groupCallLog(room, "@me:x", 0, 4000)[0].result, "ringing");
  assert.equal(groupCallLog(room, "@me:x", 0, 6000)[0].result, "missed");
});
