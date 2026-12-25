// Someone who only knows a password must not be able to replace an account's keys.
// A key change needs a device the account has signed, or an administrator's permission.
import { createPublicKey, randomUUID, verify } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const notAllowed = "COM.ANOMYCHAT.KEY_RESET_NOT_ALLOWED";
const allowedForMs = 24 * 60 * 60 * 1000;
const maxWaiting = 1000;
const file = process.env.ADMIN_KEY_RESETS_PATH
  || join(process.env.ADMIN_AUDIT_PATH ? dirname(process.env.ADMIN_AUDIT_PATH) : join(dirname(fileURLToPath(import.meta.url)), "data"), "key-resets.json");

let queue = Promise.resolve();
/** Reads the list each time, because the command below changes it from another process. */
function change(edit) {
  const run = queue.then(async () => {
    const saved = await readFile(file, "utf8").then(JSON.parse).catch((error) => {
      if (error.code === "ENOENT") return {};
      throw error;
    });
    const items = new Map(Object.entries(saved).filter(([, item]) => item.state === "waiting" || Date.now() - item.at < allowedForMs));
    const before = JSON.stringify([...items]);
    const result = edit(items);
    if (JSON.stringify([...items]) !== before) {
      const tmp = `${file}.${randomUUID()}.tmp`;
      await writeFile(tmp, JSON.stringify(Object.fromEntries(items)), { mode: 0o600 });
      await rename(tmp, file);
    }
    return result;
  });
  queue = run.catch(() => {});
  return run;
}

export const waitingResets = () => change((items) => [...items].filter(([, item]) => item.state === "waiting").map(([userId, item]) => ({ userId, at: item.at })));
export const askForReset = (userId) => change((items) => {
  if (!items.has(userId) && items.size < maxWaiting) items.set(userId, { state: "waiting", at: Date.now() });
});
export const allowReset = (userId) => change((items) => { items.set(userId, { state: "allowed", at: Date.now() }); });
export const refuseReset = (userId) => change((items) => items.delete(userId));

/** Permission covers one reset: it ends once the account's main key has changed. */
export const resetAllowed = (userId, masterKey) => change((items) => {
  const item = items.get(userId);
  if (item?.state !== "allowed") return false;
  item.masterKey ??= masterKey;
  if (item.masterKey === masterKey) return true;
  items.delete(userId);
  return false;
});

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

/** Whether `device` carries a valid signature from the account's own signing key. */
export function signedByOwner(userId, deviceId, device, signingKey) {
  const key = Object.values(signingKey?.keys ?? {})[0];
  const signature = device?.signatures?.[userId]?.[`ed25519:${key}`];
  if (!key || !signature || device.user_id !== userId || device.device_id !== deviceId) return false;
  const { signatures: _signatures, unsigned: _unsigned, ...signed } = device;
  try {
    const publicKey = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(key, "base64").toString("base64url") }, format: "jwk" });
    return verify(null, Buffer.from(canonical(signed)), publicKey, Buffer.from(signature, "base64"));
  } catch { return false; }
}

/** The account behind `token`, and whether it may change its keys now. */
export async function keyAccess(matrix, token) {
  const { user_id: userId, device_id: deviceId } = await matrix("/_matrix/client/v3/account/whoami", token);
  const keys = await matrix("/_matrix/client/v3/keys/query", token, "POST", { device_keys: { [userId]: [] } });
  const masterKey = Object.values(keys.master_keys?.[userId]?.keys ?? {})[0];
  const allowed = !masterKey
    || signedByOwner(userId, deviceId, keys.device_keys?.[userId]?.[deviceId], keys.self_signing_keys?.[userId])
    || await resetAllowed(userId, masterKey);
  return { userId, allowed };
}

// On the server: docker compose exec admin node infra/local/key-resets.mjs allow @name:chat.example.com
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , action, name = ""] = process.argv;
  const userId = name.startsWith("@") ? name : `@${name}:${process.env.ADMIN_MATRIX_SERVER_NAME}`;
  if (action === "list") for (const item of await waitingResets()) console.log(item.userId, new Date(item.at).toISOString());
  else if (action === "allow" && /^@[a-z0-9._=/+-]+:[^\s]+$/.test(userId)) {
    await allowReset(userId);
    console.log(`${userId} can make a new recovery key once in the next 24 hours.`);
  } else {
    console.error("Use: list, or allow <username>");
    process.exitCode = 1;
  }
}
