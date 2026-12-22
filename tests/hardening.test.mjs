import test from "node:test";
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { linkParts } = await import("../src/links.ts");
const { addPending, dropPending, duePending } = await import("../src/expiry.ts");
const { changedIdentities, requireKnownIdentities } = await import("../src/identity.ts");
const { mediaProof } = await import("../src/media.ts");

test("links show the address they really open", () => {
  assert.deepEqual(linkParts("see https://example.com/a."), ["see ", { href: "https://example.com/a" }, "."]);
  // Cyrillic "a" in the domain.
  assert.deepEqual(linkParts("https://\u0430pple.com"), [{ href: "https://xn--pple-43d.com/" }]);
  assert.deepEqual(linkParts("https://evil.example/\u202Emoc.knab"), [{ href: "https://evil.example/" }, "\u202Emoc.knab"]);
  assert.deepEqual(linkParts("javascript:alert(1)"), ["javascript:alert(1)"]);
});

test("disappearing messages stay listed until they are deleted", () => {
  addPending("@me:x", { roomId: "!r:x", eventId: "$1", at: 100 });
  addPending("@me:x", { roomId: "!r:x", eventId: "$1", at: 100 });
  addPending("@me:x", { roomId: "!r:x", eventId: "$2", at: 900 });
  assert.deepEqual(duePending("@me:x", 500).map((item) => item.eventId), ["$1"]);
  dropPending("@me:x", "$1");
  assert.equal(JSON.parse(store.get("anomychat-pending-expiry-v1:@me:x")).length, 1);
  assert.deepEqual(duePending("@other:x", Infinity), []);
});

const status = (needsUserApproval, was = false, is = false) => ({ needsUserApproval, wasCrossSigningVerified: () => was, isCrossSigningVerified: () => is });
const people = { "@ok:x": status(false), "@reset:x": status(true), "@wasverified:x": status(false, true) };
const client = { getUserId: () => "@me:x", getCrypto: () => ({ getUserVerificationStatus: async (id) => people[id] }) };
const roomOf = (joined, invited = []) => ({ getJoinedMembers: () => joined.map((userId) => ({ userId })), getMembersWithMembership: () => invited.map((userId) => ({ userId })) });

test("a replaced identity stops sending, for members and people invited", async () => {
  assert.deepEqual(await changedIdentities(client, roomOf(["@me:x", "@ok:x", "@reset:x"], ["@wasverified:x"])), ["@reset:x", "@wasverified:x"]);
  await assert.rejects(requireKnownIdentities(client, roomOf(["@reset:x"])));
  await requireKnownIdentities(client, roomOf(["@me:x", "@ok:x"]));
});

test("a view-once proof depends on the attachment key", () => {
  assert.notEqual(mediaProof({ key: { k: "a" } }), mediaProof({ key: { k: "b" } }));
});
