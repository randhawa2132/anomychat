import assert from "node:assert/strict";
import { test } from "node:test";
import { fcmPayload } from "./fcm.mjs";

test("Android push includes only generic notification text", () => {
  const message = fcmPayload("device-token");
  assert.equal(message.token, "device-token");
  assert.deepEqual(Object.keys(message), ["token", "notification", "android"]);
  assert.equal(message.notification.title, "New message");
  assert.equal(message.android.priority, "high");
  assert.equal(message.android.notification.channel_id, "messages");
});

test("Android push carries only the room alias, grouped per room", () => {
  const message = fcmPayload("device-token", "message", "alias");
  assert.deepEqual(message.data, { room: "alias" });
  assert.equal(message.android.notification.tag, "message:alias");
});

test("call alerts ring on their own channel and expire", () => {
  const message = fcmPayload("device-token", "call", "alias");
  assert.equal(message.notification.title, "Incoming call");
  assert.equal(message.android.notification.channel_id, "calls");
  assert.equal(message.android.notification.tag, "call:alias");
  assert.equal(message.android.ttl, "45s");
});
