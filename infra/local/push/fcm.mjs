import { readFile } from "node:fs/promises";
import { JWT } from "google-auth-library";

export async function createFcm(path) {
  let serviceAccount;
  try { serviceAccount = JSON.parse(await readFile(path, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  const { project_id: projectId, client_email: email, private_key: key } = serviceAccount;
  if (!/^[a-z][a-z0-9-]{3,63}$/.test(projectId) || typeof email !== "string" || typeof key !== "string") throw new Error("Invalid Firebase service account file");
  const auth = new JWT({ email, key, scopes: ["https://www.googleapis.com/auth/firebase.messaging"] });
  return async (registrationToken, kind = "message", room, video = false, caller, ring) => {
    const { token } = await auth.getAccessToken();
    if (!token) throw new Error("Firebase service account could not obtain an access token");
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: fcmPayload(registrationToken, kind, room, video, caller, ring) }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      const error = new Error("FCM rejected Android notification");
      error.statusCode = response.status;
      const details = (await response.json().catch(() => ({}))).error?.details;
      if (badToken(response.status, details)) error.code = "messaging/registration-token-not-registered";
      throw error;
    }
  };
}

/** Whether Firebase says the device token is dead, not just that this one message was refused. */
export function badToken(status, details) {
  if (status === 404) return true;
  return status === 400 && Array.isArray(details) && details.some((detail) => detail?.fieldViolations?.some?.((violation) => violation?.field === "message.token"));
}

/** The app builds the alert itself, so Google only sees its kind and per-device codes for the room and caller. */
export function fcmPayload(registrationToken, kind = "message", room, video = false, caller, ring) {
  return {
    token: registrationToken,
    // A call alert is useless once the call has stopped ringing.
    android: { priority: "high", ...(["call", "answered"].includes(kind) ? { ttl: "45s" } : {}) },
    data: { kind, ...(room ? { room } : {}), ...(video ? { video: "1" } : {}), ...(caller ? { caller } : {}), ...(ring ? { ring } : {}) },
  };
}
