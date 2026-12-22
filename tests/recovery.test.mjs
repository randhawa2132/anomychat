import test from "node:test";
import assert from "node:assert/strict";
import { recoveryLoss, replaceRecoveryKey } from "../src/recovery.ts";

function fakeClient({ unlocked = true, password = "right" } = {}) {
  const calls = [];
  const crypto = {
    isCrossSigningReady: async () => unlocked,
    getCrossSigningStatus: async () => ({ privateKeysCachedLocally: { masterKey: unlocked, selfSigningKey: unlocked, userSigningKey: unlocked } }),
    getKeyBackupInfo: async () => ({ version: "1" }),
    getSessionBackupPrivateKey: async () => unlocked ? new Uint8Array(32) : null,
    getActiveSessionBackupVersion: async () => unlocked ? "1" : null,
    createRecoveryKeyFromPassphrase: async () => ({ encodedPrivateKey: "new key", privateKey: new Uint8Array(32) }),
    resetEncryption: async () => { calls.push("reset"); },
    bootstrapSecretStorage: async (options) => { calls.push(options.setupNewKeyBackup ? "storage+backup" : "storage"); },
  };
  const client = { getCrypto: () => crypto, deleteMultipleDevices: async (devices, auth) => {
    assert.deepEqual(devices, []);
    if (auth?.password !== password) throw new Error("wrong password");
    calls.push("password");
  } };
  return { client, calls };
}
const auth = (password) => (request) => request({ type: "m.login.password", password });

test("an unlocked device replaces its key and keeps everything", async () => {
  const { client, calls } = fakeClient();
  const loss = await recoveryLoss(client);
  assert.deepEqual(loss, { identity: false, messages: false });
  assert.equal(await replaceRecoveryKey(client, loss), "new key");
  assert.deepEqual(calls, ["storage"]);
});

test("starting over checks the password before deleting anything", async () => {
  const { client, calls } = fakeClient({ unlocked: false });
  const loss = await recoveryLoss(client);
  assert.deepEqual(loss, { identity: true, messages: true });
  await assert.rejects(replaceRecoveryKey(client, loss));
  await assert.rejects(replaceRecoveryKey(client, loss, auth("wrong")));
  assert.deepEqual(calls, []);
  await replaceRecoveryKey(client, loss, auth("right"));
  assert.deepEqual(calls, ["password", "reset", "storage"]);
});

test("a missing backup alone does not replace the identity", async () => {
  const { client, calls } = fakeClient();
  await replaceRecoveryKey(client, { identity: false, messages: true }, auth("right"));
  assert.deepEqual(calls, ["password", "storage+backup"]);
});
