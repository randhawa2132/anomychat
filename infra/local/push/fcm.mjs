import { readFile } from "node:fs/promises";
import { JWT } from "google-auth-library";

export async function createFcm(path) {
  let serviceAccount;
  try { serviceAccount = JSON.parse(await readFile(path, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
  const { project_id: projectId, client_email: email, private_key: key } = serviceAccount;
  if (!/^[a-z][a-z0-9-]{3,63}$/.test(projectId) || typeof email !== "string" || typeof key !== "string") throw new Error("Invalid Firebase service account file");
  const auth = new JWT({ email, key, scopes: ["https://www.googleapis.com/auth/firebase.messaging"] });
  return async (registrationToken, kind = "message", room) => {
    const { token } = await auth.getAccessToken();
    if (!token) throw new Error("Firebase service account could not obtain an access token");
    const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: fcmPayload(registrationToken, kind, room) }),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      const error = new Error("FCM rejected Android notification");
      error.statusCode = response.status;
      // The payload is fixed, so 400 means the device token is wrong.
      if (response.status === 404 || response.status === 400) error.code = "messaging/registration-token-not-registered";
      throw error;
    }
  };
}

const text = {
  message: ["New message", "Open the app to read it."],
  call: ["Incoming call", "Tap to open the app and answer."],
  test: ["Test alert", "Background alerts are ready on this device."],
};

/** Generic wording and a room alias only: Google never sees names, text or room IDs. */
export function fcmPayload(registrationToken, kind = "message", room) {
  const call = kind === "call";
  const [title, body] = text[kind];
  return {
    token: registrationToken,
    notification: { title, body },
    android: {
      priority: "high",
      // A call alert is useless once the call has stopped ringing.
      ...(call ? { ttl: "45s" } : {}),
      // One alert per room and kind; channels are created in MainActivity.
      notification: { channel_id: call ? "calls" : "messages", ...(room ? { tag: `${kind}:${room}` } : {}) },
    },
    ...(room ? { data: { room } } : {}),
  };
}
