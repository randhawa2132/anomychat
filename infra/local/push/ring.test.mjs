import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ringableInvites } from "./subscriptions.mjs";

// Stand-in for Synapse: tokens are user names; only alice and bob are in the room.
const synapse = createServer((request, response) => {
  const user = `@${request.headers.authorization?.slice(7)}:example.com`;
  const known = ["@alice:example.com", "@mallory:example.com"].includes(user);
  const members = request.url.includes("/joined_members");
  const allowed = members ? user === "@alice:example.com" : known;
  response.writeHead(allowed ? 200 : members ? 403 : 401);
  response.end(JSON.stringify(members ? { joined: { "@alice:example.com": {}, "@bob:example.com": {} } } : { user_id: user }));
});
await new Promise((resolve) => synapse.listen(0, "127.0.0.1", resolve));
process.env.PUSH_PORT = "39417";
process.env.SYNAPSE_URL = `http://127.0.0.1:${synapse.address().port}`;
process.env.PUSH_DATA_DIR = await mkdtemp(join(tmpdir(), "push-"));
process.env.PUBLIC_PUSH_GATEWAY_URL = "https://example.com/_matrix/push/v1/notify";
await import("./server.mjs");
after(() => setTimeout(() => process.exit(), 50));

const ring = (token, roomId, state) => fetch("http://127.0.0.1:39417/_push/v1/ring", {
  method: "POST", headers: token ? { Authorization: `Bearer ${token}` } : {}, body: JSON.stringify({ roomId, state }),
}).then((response) => response.status);

test("only signed-in room members can ring a room, and not repeatedly", async () => {
  assert.equal(await ring("", "!room:example.com"), 401);
  assert.equal(await ring("mallory", "!room:example.com"), 403);
  assert.equal(await ring("alice", "../admin"), 400);
  assert.equal(await ring("alice", "!room:example.com"), 200);
  assert.equal(await ring("alice", "!room:example.com"), 429);
});

test("only the caller of a live ring can report it missed", async () => {
  assert.equal(await ring("alice", "!room:example.com", "nonsense"), 400);
  assert.equal(await ring("mallory", "!room:example.com", "missed"), 403);
  assert.equal(await ring("alice", "!room:example.com", "missed"), 200);
});

test("the mobile app may call the gateway, other websites may not", async () => {
  const preflight = (origin) => fetch("http://127.0.0.1:39417/_push/v1/native-subscriptions", { method: "OPTIONS", headers: { Origin: origin } });
  assert.equal((await preflight("https://localhost")).headers.get("access-control-allow-origin"), "https://localhost");
  assert.equal((await preflight("https://evil.example")).headers.get("access-control-allow-origin"), null);
});

test("an invited person rings only for an inviter from the same small room", () => {
  const invites = [{ sender: "@a:x", state_key: "@b:x" }, { sender: "@a:x", state_key: "@stranger:x" }, { sender: "@c:x", state_key: "@d:x" }];
  assert.deepEqual(ringableInvites(invites, "@a:x", [["@a:x", "@b:x", "@d:x"]], 6), ["@b:x"]);
  assert.deepEqual(ringableInvites(invites, "@a:x", [["@a:x", "@b:x", "3", "4", "5", "6", "7"], null], 6), []);
  assert.deepEqual(ringableInvites(invites, "@a:x", [["@b:x", "@d:x"]], 6), []);
});
