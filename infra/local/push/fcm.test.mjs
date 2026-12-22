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

test("Android push carries only the opaque room id, grouped per room", () => {
  const message = fcmPayload("device-token", "message", "!abc:example.com");
  assert.deepEqual(message.data, { roomId: "!abc:example.com" });
  assert.equal(message.android.notification.tag, "message:!abc:example.com");
});

test("call alerts ring on their own channel and expire", () => {
  const message = fcmPayload("device-token", "call", "!abc:example.com");
  assert.equal(message.notification.title, "Incoming call");
  assert.equal(message.android.notification.channel_id, "calls");
  assert.equal(message.android.notification.tag, "call:!abc:example.com");
  assert.equal(message.android.ttl, "45s");
});
