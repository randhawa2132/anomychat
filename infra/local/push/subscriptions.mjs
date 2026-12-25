const maxSubscriptionsPerAccount = 10;

export function trimSubscriptions(subscriptions, owner) {
  const owned = Object.keys(subscriptions).filter((key) => subscriptions[key].owner === owner);
  for (const key of owned.slice(0, -maxSubscriptionsPerAccount)) delete subscriptions[key];
}

const pushHosts = ["fcm.googleapis.com", "jmt17.google.com", "updates.push.services.mozilla.com"];
const pushDomains = [".push.apple.com", ".notify.windows.com", ".wns.windows.com"];

/** Keeps only the fields web-push needs, or returns null for anything but a known push provider. */
export function cleanSubscription(value) {
  try {
    const { endpoint, keys } = value;
    const url = new URL(endpoint);
    // The exact match means web-push's own URL parser reads the same host.
    if (url.href !== endpoint || endpoint.length > 2048 || url.protocol !== "https:" || url.username || url.password || url.port || !/^[a-z0-9.-]+$/.test(url.hostname)) return null;
    if (!pushHosts.includes(url.hostname) && !pushDomains.some((domain) => url.hostname.endsWith(domain))) return null;
    if (![keys.p256dh, keys.auth].every((key) => typeof key === "string" && /^[A-Za-z0-9_=-]{16,256}$/.test(key))) return null;
    // The sizes web-push insists on.
    if (Buffer.from(keys.p256dh, "base64url").length !== 65 || Buffer.from(keys.auth, "base64url").length < 16) return null;
    return { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
  } catch { return null; }
}

export function validEventId(value) {
  return typeof value === "string" && /^\$[A-Za-z0-9._~:+/=-]{1,254}$/.test(value);
}

/** Allows `limit` calls per key in each time window. */
export function createLimiter(limit, windowMs, maxKeys = 10000) {
  const windows = new Map();
  return (key, now = Date.now()) => {
    const current = windows.get(key);
    if (current && now - current.start < windowMs) return ++current.count <= limit;
    windows.delete(key);
    windows.set(key, { start: now, count: 1 });
    if (windows.size > maxKeys) windows.delete(windows.keys().next().value);
    return true;
  };
}

/** Who an account has blocked, and which rooms it muted until when. Read from its own account data. */
export function cleanPreferences(ignored, mutes, now = Date.now()) {
  const blocked = Object.keys(ignored?.ignored_users || {}).filter((id) => id.startsWith("@") && id.length <= 255).slice(0, 1000);
  const muted = Object.fromEntries(Object.entries(mutes?.rooms || {}).filter(([id, until]) => id.startsWith("!") && id.length <= 255 && Number.isFinite(until) && until > now).slice(0, 1000));
  return { blocked, muted };
}

/** Invited people ring only for the person who invited them, and only when both are in the same small room. Otherwise anyone sharing a large room could ring them. */
export function ringableInvites(invites, caller, rooms, maxMembers) {
  const known = new Set(rooms.filter((members) => members?.includes(caller) && members.length <= maxMembers).flat());
  return invites.filter((event) => event?.sender === caller && known.has(event.state_key)).map((event) => event.state_key);
}
