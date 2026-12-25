// Someone who only knows a password must not be able to replace an account's keys.
// A key change needs a device the account has signed, or an administrator's permission.
import { createPublicKey, randomInt, randomUUID, verify } from "node:crypto";
import { readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const notAllowed = "COM.ANOMYCHAT.KEY_RESET_NOT_ALLOWED";
const allowedForMs = 24 * 60 * 60 * 1000;
const waitsForMs = 7 * allowedForMs;
const maxWaiting = 1000;
const maxPerPerson = 20;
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
    const items = new Map(Object.entries(saved).filter(([, item]) => Date.now() - item.at < (item.state === "waiting" ? waitsForMs : allowedForMs)));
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

export const waitingResets = () => change((items) => [...items.values()].filter((item) => item.state === "waiting").map(({ userId, code, at }) => ({ userId, code, at })));

/** Notes that this device asks for a reset. The person tells the administrator the returned code. */
export const askForReset = (userId, deviceId) => change((items) => {
  const key = `${userId} ${deviceId}`;
  if (items.has(key)) return items.get(key).code;
  const mine = [...items].filter(([, item]) => item.userId === userId && item.state === "waiting");
  if (mine.length >= maxPerPerson) items.delete(mine[0][0]);
  if (items.size >= maxWaiting) return null;
  const used = new Set([...items.values()].map((item) => item.code));
  let code;
  do code = String(randomInt(1_000_000)).padStart(6, "0"); while (used.has(code));
  items.set(key, { userId, code, state: "waiting", at: Date.now() });
  return code;
});

/** Allows the device behind `code`, and drops the person's other requests. Returns whose it was. */
export const allowReset = (code) => change((items) => {
  const found = [...items].find(([, item]) => item.code === code && item.state === "waiting");
  if (!found) return null;
  const [key, { userId }] = found;
  for (const [other, item] of items) if (item.userId === userId) items.delete(other);
  items.set(key, { userId, code, state: "allowed", at: Date.now() });
  return userId;
});
export const refuseReset = (code) => change((items) => {
  const found = [...items].find(([, item]) => item.code === code && item.state === "waiting");
  if (found) items.delete(found[0]);
  return found?.[1].userId ?? null;
});

/** Permission covers one reset by the device that asked: it ends once the account's main key has changed. */
export const resetAllowed = (userId, deviceId, masterKey) => change((items) => {
  const key = `${userId} ${deviceId}`;
  const item = items.get(key);
  if (item?.state !== "allowed") return false;
  item.masterKey ??= masterKey;
  if (item.masterKey === masterKey) return true;
  items.delete(key);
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
    || await resetAllowed(userId, deviceId, masterKey);
  return { userId, deviceId, allowed };
}

// On the server: docker compose exec admin node infra/local/key-resets.mjs allow CODE
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [, , action, code] = process.argv;
  if (action === "list") for (const item of await waitingResets()) console.log(item.code, item.userId, new Date(item.at).toISOString());
  else if (action === "allow" && /^\d{6}$/.test(code ?? "")) {
    const userId = await allowReset(code);
    if (userId) console.log(`${userId} can make a new recovery key once in the next 24 hours.`);
    else { console.error("Nobody is waiting with this code."); process.exitCode = 1; }
  } else {
    console.error("Use: list, or allow <the 6-digit code shown in the app>");
    process.exitCode = 1;
  }
}
