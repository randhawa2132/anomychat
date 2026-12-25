import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = await mkdtemp(join(tmpdir(), "anomychat-resets-"));
process.env.ADMIN_KEY_RESETS_PATH = join(dir, "resets.json");
const { allowReset, askForReset, keyAccess, refuseReset, resetAllowed, waitingResets } = await import("../infra/local/key-resets.mjs");
test.after(() => rm(dir, { recursive: true, force: true }));

const user = "@alice:chat.example.com";
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const owner = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("base64").replace(/=+$/, "");
/** The server's answers for an account whose PHONE is signed and whose LAPTOP is not. */
function server({ device, claims = device, masterKey = "master1" }) {
  const signature = sign(null, Buffer.from(`{"algorithms":["a"],"device_id":"PHONE","keys":{"x":"é"},"user_id":"${user}"}`), privateKey).toString("base64").replace(/=+$/, "");
  const phone = { user_id: user, device_id: claims, algorithms: ["a"], keys: { x: "é" }, signatures: { [user]: { [`ed25519:${owner}`]: signature } }, unsigned: { device_display_name: "Phone" } };
  return async (path) => path.endsWith("whoami") ? { user_id: user, device_id: device } : {
    master_keys: masterKey ? { [user]: { keys: { m: masterKey } } } : {},
    self_signing_keys: { [user]: { keys: { s: owner } } },
    device_keys: { [user]: { [device]: phone } },
  };
}
const allowed = async (options) => (await keyAccess(server(options), "token")).allowed;

test("only a device signed by its owner may change keys", async () => {
  assert.equal(await allowed({ device: "PHONE" }), true);
  assert.equal(await allowed({ device: "LAPTOP" }), false, "a copied signature belongs to another device");
  assert.equal(await allowed({ device: "LAPTOP", claims: "PHONE" }), false);
  assert.equal(await allowed({ device: "LAPTOP", masterKey: null }), true, "a new account has no keys yet");
});

test("a permission covers one reset by the device that asked", async () => {
  const code = await askForReset(user, "LAPTOP");
  assert.match(code, /^\d{6}$/);
  assert.equal(await askForReset(user, "LAPTOP"), code);
  const thief = await askForReset(user, "THIEF");
  assert.deepEqual((await waitingResets()).map((item) => item.code), [code, thief]);
  assert.equal(await allowed({ device: "LAPTOP" }), false, "asking is not enough");
  assert.equal(await allowReset(code), user);
  assert.deepEqual(await waitingResets(), [], "the other request is dropped");
  assert.equal(await allowed({ device: "THIEF" }), false, "another device cannot use it");
  assert.equal(await allowed({ device: "LAPTOP" }), true);
  assert.equal(await allowed({ device: "LAPTOP", masterKey: "master2" }), false, "the keys were replaced");
  assert.equal(await resetAllowed(user, "LAPTOP", "master1"), false);
});

test("refused, unknown and old requests give nothing", async (t) => {
  assert.equal(await refuseReset(await askForReset(user, "LAPTOP")), user);
  assert.equal(await allowReset("000000x"), null);
  assert.equal(await resetAllowed(user, "LAPTOP", "master1"), false);
  await allowReset(await askForReset(user, "LAPTOP"));
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 25 * 60 * 60 * 1000 });
  assert.equal(await resetAllowed(user, "LAPTOP", "master1"), false);
});

test("one account cannot fill the list", async () => {
  for (let n = 0; n < 25; n++) await askForReset(user, `D${n}`);
  assert.equal((await waitingResets()).length, 20);
});
