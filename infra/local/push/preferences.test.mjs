import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { JWT } from "google-auth-library";

// Stand-ins for Google and Synapse.
JWT.prototype.getAccessToken = async () => ({ token: "t" });
const sent = [];
let ringStamp;
let ignored = {};
let mutes = {};
const real = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const target = String(url);
  if (target.startsWith("http://127.0.0.1:")) return real(url, options);
  const reply = (body) => new Response(JSON.stringify(body), { status: 200 });
  if (target.includes("fcm.googleapis.com")) { const { kind, ring } = JSON.parse(options.body).message.data; sent.push(kind); ringStamp = ring ?? ringStamp; return reply({}); }
  if (target.endsWith("/whoami")) return reply({ user_id: `@${options.headers.Authorization.slice(7)}:x` });
  if (target.endsWith("/joined_members")) return reply({ joined: { "@alice:x": {}, "@bob:x": {} } });
  if (target.endsWith("m.ignored_user_list")) return reply(ignored);
  if (target.endsWith("org.anomychat.mutes")) return reply(mutes);
  throw new Error(target);
};
const dir = await mkdtemp(join(tmpdir(), "push-"));
const key = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
await writeFile(join(dir, "fcm-service-account.json"), JSON.stringify({ project_id: "test-project", client_email: "a@b.c", private_key: key }));
await writeFile(join(dir, "subscriptions.json"), JSON.stringify({ phone: { owner: "@bob:x", token: "secret", kind: "fcm", registrationToken: "r".repeat(30), seen: Date.now() } }));
Object.assign(process.env, { PUSH_PORT: "39418", PUSH_DATA_DIR: dir, PUBLIC_PUSH_GATEWAY_URL: "https://example.com/_matrix/push/v1/notify" });
await import("./server.mjs");
after(() => setTimeout(() => process.exit(), 50));

const post = (path, token, body = {}) => fetch(`http://127.0.0.1:39418${path}`, { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: JSON.stringify(body) }).then((response) => response.json());
const message = (id) => post("/_matrix/push/v1/notify", "", { notification: { event_id: id, room_id: "!quiet:x", devices: [{ pushkey: "phone", app_id: "org.anomychat.android", data: { gateway_token: "secret" } }] } });

test("a timed mute keeps message alerts silent", async () => {
  await message("$one"); assert.deepEqual(sent.splice(0), ["message"]);
  mutes = { rooms: { "!quiet:x": Date.now() + 60_000 } };
  await post("/_push/v1/preferences", "bob");
  await message("$two"); assert.deepEqual(sent.splice(0), []);
  mutes = {};
  await post("/_push/v1/preferences", "bob");
  await message("$three"); assert.deepEqual(sent.splice(0), ["message"]);
});

test("a blocked caller cannot ring the phone", async () => {
  ignored = { ignored_users: { "@alice:x": {} } };
  await post("/_push/v1/preferences", "bob");
  await post("/_push/v1/ring", "alice", { roomId: "!call:x" });
  await post("/_push/v1/ring", "alice", { roomId: "!call:x", state: "missed" });
  assert.deepEqual(sent.splice(0), []);
  ignored = {};
  await post("/_push/v1/preferences", "bob");
  await post("/_push/v1/ring", "alice", { roomId: "!other:x" });
  assert.deepEqual(sent.splice(0), ["call"]);
});

test("a phone can decline without the app running, but only its own call and with its own secret", async () => {
  const { createHmac } = await import("node:crypto");
  const alias = (id) => createHmac("sha256", "secret").update(id).digest("base64url").slice(0, 22);
  const declined = (user, ring = "r1", room = "!ring:x") => fetch(`http://127.0.0.1:39418/_push/v1/ring?room=${encodeURIComponent(room)}&ring=${ring}`, { headers: { Authorization: `Bearer ${user}` } }).then((response) => response.json()).then((result) => result.declined);
  const decline = (body) => post("/_push/v1/decline", "", { pushKey: "phone", token: "secret", room: alias("!ring:x"), ring: ringStamp, ...body });
  await post("/_push/v1/ring", "alice", { roomId: "!ring:x", ring: "r1" });
  await decline({ token: "wrong" });
  await decline({ pushKey: "__proto__" });
  await decline({ room: "!ring:x" });
  // A slow decline of an earlier call.
  await decline({ ring: String(ringStamp - 5000) });
  await decline({ ring: undefined });
  assert.equal(await declined("alice"), false);
  sent.length = 0;
  await decline({});
  assert.equal(await declined("alice"), true);
  assert.equal(await declined("mallory"), false);
  // The poll of the next call does not read this decline.
  assert.equal(await declined("alice", "r2"), false);
  assert.deepEqual(sent.splice(0), ["answered"]);
});
