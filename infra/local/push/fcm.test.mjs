import assert from "node:assert/strict";
import { test } from "node:test";
import { badToken, fcmPayload } from "./fcm.mjs";

test("Android push carries only the kind and the room alias", () => {
  assert.deepEqual(fcmPayload("device-token"), { token: "device-token", android: { priority: "high" }, data: { kind: "message" } });
  assert.deepEqual(fcmPayload("device-token", "message", "alias").data, { kind: "message", room: "alias" });
});

test("call alerts expire with the call", () => {
  const message = fcmPayload("device-token", "call", "alias", true);
  assert.deepEqual(message.data, { kind: "call", room: "alias", video: "1" });
  assert.equal(message.android.ttl, "45s");
  assert.equal(fcmPayload("device-token", "call", "alias", true, "caller-code").data.caller, "caller-code");
  assert.equal(fcmPayload("device-token", "missed", "alias").android.ttl, undefined);
});

test("only a dead token removes a device", () => {
  assert.equal(badToken(404), true);
  assert.equal(badToken(400, [{ fieldViolations: [{ field: "message.token" }] }]), true);
  assert.equal(badToken(400, [{ fieldViolations: [{ field: "message.data" }] }]), false);
  assert.equal(badToken(400), false);
  assert.equal(badToken(503), false);
});
