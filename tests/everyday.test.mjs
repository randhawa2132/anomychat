import assert from "node:assert/strict";
import { test } from "node:test";
import { nextCamera, shownAsMirror } from "../src/camera.ts";
import { joinLink, readJoinLink } from "../src/join-link.ts";
import { memberId as appMemberId } from "../src/member-id.ts";
import { memberId } from "../infra/local/member-id.mjs";
import { cleanPreferences } from "../infra/local/push/subscriptions.mjs";

test("an invite link carries the room after the #", () => {
  const link = joinLink("https://chat.example.com", "!abc:example.com", "Book & club #1");
  assert.equal(new URL(link).search, "");
  assert.deepEqual(readJoinLink(link), { roomId: "!abc:example.com", name: "Book & club #1" });
  assert.equal(readJoinLink(`  ${link} `).roomId, "!abc:example.com");
  for (const bad of ["bob", "https://x.y/#join=abc", "https://x.y/#join=!a/../b", "#name=x"]) assert.equal(readJoinLink(bad), null);
});

test("alert settings keep only valid blocks and running mutes", () => {
  assert.deepEqual(cleanPreferences({ ignored_users: { "@bob:x": {}, bad: {} } }, { rooms: { "!a:x": 200, "!b:x": 50, c: 900, "!d:x": "soon" } }, 100), { blocked: ["@bob:x"], muted: { "!a:x": 200 } });
  assert.deepEqual(cleanPreferences({}, null), { blocked: [], muted: {} });
});

test("the app and the admin panel give an account the same ID", async () => {
  const ids = new Set();
  for (let index = 0; index < 500; index++) {
    const id = memberId(`@person${index}:x`);
    assert.match(id, /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    assert.equal(id, await appMemberId(`@person${index}:x`));
    ids.add(id);
  }
  assert.equal(ids.size, 500);
});

test("only the front camera is shown as a mirror, and flipping finds the other side", () => {
  assert.equal(shownAsMirror("user", ""), true);
  assert.equal(shownAsMirror("environment", "camera2 1, facing front"), false);
  assert.equal(shownAsMirror(undefined, "camera2 0, facing back"), false);
  assert.equal(shownAsMirror(undefined, "HD Webcam"), true);
  const phone = [{ deviceId: "f", label: "camera2 1, facing front" }, { deviceId: "g", label: "camera2 3, facing front" }, { deviceId: "b", label: "camera2 0, facing back" }, { deviceId: "w", label: "camera2 2, facing back" }];
  assert.equal(nextCamera(phone, "f", true).deviceId, "b");
  assert.equal(nextCamera(phone, "b", false).deviceId, "f");
  assert.equal(nextCamera(phone.slice(0, 1), "f", true), undefined);
});
