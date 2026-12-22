import { test } from "node:test";
import { strict as assert } from "node:assert";
import { cleanSubscription, createLimiter, trimSubscriptions, validEventId } from "../infra/local/push/subscriptions.mjs";

test("push subscriptions stay bounded per account, preserving newer devices", () => {
  const subscriptions = { other: { owner: "@other:test" } };
  for (let index = 0; index < 12; index++) {
    subscriptions[`device-${index}`] = { owner: "@alice:test" };
    trimSubscriptions(subscriptions, "@alice:test");
  }
  assert.equal(Object.keys(subscriptions).length, 11);
  assert.equal(subscriptions["device-0"], undefined);
  assert.equal(subscriptions["device-1"], undefined);
  assert.ok(subscriptions["device-11"]);
  assert.ok(subscriptions.other);
});

const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };

test("only exact push provider addresses are accepted, without extra fields", () => {
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  assert.deepEqual(cleanSubscription({ endpoint, keys, extra: "x".repeat(1000) }), { endpoint, keys });
  assert.ok(cleanSubscription({ endpoint: "https://web.push.apple.com/abc", keys }));
  for (const bad of ["https://evil.example;.push.apple.com/", "https://evil.example\\@fcm.googleapis.com/", "https://fcm.googleapis.com:8443/x", "http://fcm.googleapis.com/x", "https://fcm.googleapis.com.evil.example/", "https://a@fcm.googleapis.com/", "https://evil_x;.notify.windows.com/x"]) {
    assert.equal(cleanSubscription({ endpoint: bad, keys }), null, bad);
  }
  assert.equal(cleanSubscription({ endpoint }), null);
  assert.equal(cleanSubscription(null), null);
});

test("event ids are bounded", () => {
  assert.ok(validEventId("$abc_DEF-123"));
  assert.equal(validEventId(`$${"a".repeat(300)}`), false);
  assert.equal(validEventId({}), false);
});

test("the limiter resets after its window", () => {
  const allow = createLimiter(2, 1000);
  assert.deepEqual([allow("a", 0), allow("a", 1), allow("a", 2), allow("b", 2), allow("a", 1001)], [true, true, false, true, true]);
});
