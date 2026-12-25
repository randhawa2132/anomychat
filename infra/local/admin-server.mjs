import { createServer } from "node:http";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { execFile } from "node:child_process";
import { isIPv6 } from "node:net";
import { promisify } from "node:util";
import { memberId } from "./member-id.mjs";
import { allowReset, askForReset, keyAccess, notAllowed, refuseReset, waitingResets } from "./key-resets.mjs";

const directory = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(directory, "..", "..");
const homeserver = process.env.ADMIN_HOMESERVER_URL || "http://127.0.0.1:8008";
const publicDir = process.env.ADMIN_PUBLIC_DIR || join(projectRoot, "public");
const distDir = process.env.ADMIN_PUBLIC_DIR || join(projectRoot, "dist");
const serverMode = process.env.ADMIN_SERVER_MODE === "1";
const port = Number(process.env.ADMIN_PORT || 5174);
const sessionLifetimeMs = 30 * 60 * 1000;
const sessions = new Map();
const execFileAsync = promisify(execFile);
const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
const publicHost = process.env.ADMIN_PUBLIC_HOST;
if (publicHost) allowedHosts.add(publicHost);
const provinces = new Set(["Alberta", "British Columbia", "Manitoba", "New Brunswick", "Newfoundland and Labrador", "Northwest Territories", "Nova Scotia", "Nunavut", "Ontario", "Prince Edward Island", "Quebec", "Saskatchewan", "Yukon"]);
const auditPath = process.env.ADMIN_AUDIT_PATH || join(directory, "data", "admin-audit.jsonl");
const requestsPath = process.env.ADMIN_PASSWORD_REQUESTS_PATH || join(dirname(auditPath), "password-requests.json");
const requestHost = process.env.ADMIN_REQUEST_HOST || publicHost?.replace(/^admin\./, "");
if (requestHost) allowedHosts.add(requestHost);
allowedHosts.add("127.0.0.1:5173");
allowedHosts.add("localhost:5173");
await mkdir(dirname(auditPath), { recursive: true }).catch((error) => console.error("Could not create the admin audit directory", error));
let passwordRequests = await readFile(requestsPath, "utf8").then(JSON.parse).catch((error) => {
  if (error.code === "ENOENT") return [];
  throw error;
});
if (!Array.isArray(passwordRequests)) throw new Error("Invalid password request file.");
let requestWrite = Promise.resolve();
function savePasswordRequests() {
  // Serialize writes so a request and an admin decision cannot overwrite each other.
  requestWrite = requestWrite.catch(() => {}).then(async () => {
    const tmp = `${requestsPath}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(passwordRequests), { mode: 0o600 });
    await rename(tmp, requestsPath);
  });
  return requestWrite;
}
const requestAttempts = new Map();
const maxAttemptsPerAddress = 5;
const maxPendingRequests = 1000;
const requestWindowMs = 15 * 60 * 1000;
let recentRequests = [];
/** Drops handled requests first; a waiting one is never pushed out by a newer one. */
function trimPasswordRequests() {
  const pending = passwordRequests.filter((item) => item.state === "pending");
  const handled = passwordRequests.filter((item) => item.state !== "pending").slice(-200);
  passwordRequests = [...handled, ...pending];
  return pending.length;
}
/** One home or phone usually owns a whole IPv6 /64. */
function addressGroup(address) {
  if (!isIPv6(address) || address.startsWith("::ffff:")) return address;
  const [head, tail = ""] = address.split("::");
  const left = head.split(":").filter(Boolean);
  const right = tail.split(":").filter(Boolean);
  const groups = address.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return groups.slice(0, 4).join(":");
}
const resetInProgress = new Set();
const passwordRequestResponse = { ok: true, message: "If this is your account, an administrator can review your request. Contact them through a trusted channel to verify your identity." };
const loginFailures = new Map();
const loginFailureLimit = 5;
const loginFailureWindowMs = 15 * 60 * 1000;

async function audit(actor, action, target) {
  try {
    await appendFile(auditPath, `${JSON.stringify({ at: new Date().toISOString(), actor, action, target })}\n`, { mode: 0o600 });
  } catch (error) {
    // The change already happened; failing the response here would misreport it.
    console.error("Could not write the admin audit log", error);
  }
}

/** Client address, taken from the proxy only when this panel runs behind one. */
function clientAddress(request) {
  if (publicHost && [publicHost, requestHost].includes(request.headers.host)) {
    const forwarded = request.headers["x-forwarded-for"];
    // Caddy appends the immediate peer, so the last entry is the trustworthy one.
    const last = forwarded?.split(",").pop()?.trim();
    if (last) return last;
  }
  return request.socket.remoteAddress || "unknown";
}

function loginThrottle(address) {
  const entry = loginFailures.get(address);
  if (!entry || Date.now() - entry.first > loginFailureWindowMs) return null;
  if (entry.count < loginFailureLimit) return null;
  return Math.max(1, Math.ceil((loginFailureWindowMs - (Date.now() - entry.first)) / 60000));
}

function recordLoginFailure(address) {
  const entry = loginFailures.get(address);
  if (!entry || Date.now() - entry.first > loginFailureWindowMs) loginFailures.set(address, { first: Date.now(), count: 1 });
  else entry.count += 1;
  for (const [key, value] of loginFailures) if (Date.now() - value.first > loginFailureWindowMs) loginFailures.delete(key);
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function reply(response, status, data, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    ...headers,
  });
  response.end(JSON.stringify(data));
}

async function requestBody(request, limit = 8192) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/json") {
    throw new RequestError(415, "Send JSON.");
  }
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new RequestError(413, "Request is too large.");
    chunks.push(chunk);
  }
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new RequestError(400, "Invalid JSON.");
  }
}

async function matrix(path, token, method = "GET", body, forwardedFor) {
  const response = await fetch(new URL(path, homeserver), {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(forwardedFor ? { "X-Forwarded-For": forwardedFor } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new RequestError(response.status, typeof data.error === "string" ? data.error : `Matrix returned ${response.status}.`);
  }
  return data;
}

function cookie(request) {
  const entry = request.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith("anomychat_admin="));
  return entry?.slice("anomychat_admin=".length) || null;
}

async function currentSession(request) {
  const id = cookie(request);
  const session = id && sessions.get(id);
  if (!session) throw new RequestError(401, "Sign in as a server administrator.");
  if (Date.now() - session.lastUsed > sessionLifetimeMs) {
    sessions.delete(id);
    void matrix("/_matrix/client/v3/logout", session.token, "POST", {}).catch(() => {});
    throw new RequestError(401, "Admin session expired. Sign in again.");
  }
  // Synapse authorization can change while this cookie is still valid. Recheck
  // before local-only actions such as branding and audit reads.
  const account = await matrix(`/_synapse/admin/v2/users/${encodeURIComponent(session.userId)}`, session.token);
  if (!account.admin || account.suspended || account.deactivated) {
    sessions.delete(id);
    throw new RequestError(403, "Administrator access has been revoked.");
  }
  session.lastUsed = Date.now();
  return session;
}

const panelDeviceName = "Admin panel";
/** Signs out this administrator's panel devices left behind by a crash. */
async function revokeOldPanelDevices(login) {
  const active = new Set([login.device_id, ...[...sessions.values()].map((session) => session.deviceId)]);
  const path = `/_synapse/admin/v2/users/${encodeURIComponent(login.user_id)}/devices`;
  try {
    const { devices = [] } = await matrix(path, login.access_token);
    for (const device of devices) {
      if (device.display_name === panelDeviceName && !active.has(device.device_id)) await matrix(`${path}/${encodeURIComponent(device.device_id)}`, login.access_token, "DELETE");
    }
  } catch (error) { console.error("Could not sign out old admin panel devices", error); }
}

function sameOrigin(request, path) {
  if (!(["POST", "PUT", "PATCH", "DELETE"].includes(request.method))) return;
  // These never use the panel's cookie; native apps may call them cross-origin.
  if (path === "/_account/password-requests" || path === "/_account/key-reset" || loginPath.test(path)) return;
  const origin = request.headers.origin;
  const expected = request.headers.host === publicHost ? `https://${publicHost}` : `http://${request.headers.host}`;
  if (origin !== expected) throw new RequestError(403, "Request origin is not allowed.");
}

const loginPath = /^\/_matrix\/client\/.*\/login\/?$/;
const anyOrigin = { "Access-Control-Allow-Origin": "*" };
function bearer(request) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.authorization || "")?.[1];
  if (!token) throw new RequestError(401, "Sign in first.");
  return token;
}

/** Passes a sign-in on, always as a new device: a reused device ID would inherit that device's trust. */
async function login(request, response) {
  const { device_id: _deviceId, ...body } = await requestBody(request, 65536);
  const result = await fetch(new URL("/_matrix/client/v3/login", homeserver), {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": clientAddress(request), "X-Forwarded-Proto": "https", "User-Agent": request.headers["user-agent"] || "" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30000),
  });
  const wait = result.headers.get("retry-after");
  return reply(response, result.status, await result.json(), { ...anyOrigin, ...(wait ? { "Retry-After": wait } : {}) });
}

/** A member account on this server that the administrator may change. */
async function memberAccount(session, userId) {
  const serverName = session.userId.split(":").slice(1).join(":");
  if (typeof userId !== "string" || !userId.startsWith("@") || !userId.endsWith(`:${serverName}`)) throw new RequestError(400, "Choose a local account.");
  if (userId === session.userId) throw new RequestError(403, "You cannot do this to your own account.");
  const account = await matrix(`/_synapse/admin/v2/users/${encodeURIComponent(userId)}`, session.token);
  if (account.admin) throw new RequestError(403, "Administrator accounts cannot be changed here.");
  return account;
}

async function serviceHealth() {
  const versions = await fetch(`${homeserver}/_matrix/client/versions`, { signal: AbortSignal.timeout(5000) })
    .then((result) => result.ok ? "online" : `HTTP ${result.status}`)
    .catch(() => "offline");
  let containers = [];
  if (serverMode) return { matrix: versions, containers };
  try {
    const { stdout } = await execFileAsync("docker", [
      "compose", "-f", join(directory, "compose.yaml"), "--env-file", join(directory, ".env"),
      "ps", "--format", "json",
    ], { cwd: directory, timeout: 7000, maxBuffer: 1024 * 1024, windowsHide: true });
    containers = stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => {
      const item = JSON.parse(line);
      return { service: item.Service, state: item.State, health: item.Health || "" };
    }).filter((item) => ["postgres", "synapse", "caddy"].includes(item.service));
  } catch {
    containers = [{ service: "Docker", state: "unavailable", health: "" }];
  }
  return { matrix: versions, containers };
}

async function serveFile(response, filename, type) {
  const contents = await readFile(join(directory, filename));
  response.writeHead(200, {
    "Content-Type": type,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  });
  response.end(contents);
}

const server = createServer(async (request, response) => {
  try {
    if (!allowedHosts.has(request.headers.host)) throw new RequestError(403, "Host is not allowed.");
    const path = new URL(request.url, `http://${request.headers.host}`).pathname;
    sameOrigin(request, path);
    if (path === "/_account/password-requests" && request.method === "OPTIONS") {
      response.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" });
      return response.end();
    }
    if (path === "/_account/password-requests" && request.method === "POST") {
      const body = await requestBody(request);
      if (typeof body.username !== "string" || !/^[a-z0-9._=-]{1,64}$/.test(body.username)) throw new RequestError(400, "Enter a valid username.");
      const address = addressGroup(clientAddress(request));
      const now = Date.now();
      const attempts = (requestAttempts.get(address) || []).filter((time) => now - time < requestWindowMs);
      const allowed = attempts.length < maxAttemptsPerAddress;
      if (allowed) {
        requestAttempts.delete(address);
        requestAttempts.set(address, [...attempts, now]);
        if (requestAttempts.size > 10000) requestAttempts.delete(requestAttempts.keys().next().value);
      }
      const serverName = process.env.ADMIN_MATRIX_SERVER_NAME || (request.headers.host === requestHost ? requestHost : "localhost");
      const userId = `@${body.username}:${serverName}`;
      const alreadyPending = passwordRequests.some((item) => item.userId === userId && item.state === "pending");
      recentRequests = recentRequests.filter((time) => now - time < requestWindowMs);
      if (allowed && !alreadyPending && recentRequests.length < 50 && trimPasswordRequests() < maxPendingRequests) {
        recentRequests.push(now);
        passwordRequests.push({ id: randomBytes(16).toString("hex"), userId, at: new Date(now).toISOString(), state: "pending" });
        await savePasswordRequests();
      }
      return reply(response, 200, passwordRequestResponse, { "Access-Control-Allow-Origin": "*" });
    }
    if (loginPath.test(path) && request.method === "POST") return await login(request, response);
    // Caddy asks here before any request that replaces or removes an account's keys.
    if (path === "/_internal/key-guard") {
      if ((await keyAccess(matrix, bearer(request))).allowed) return reply(response, 200, {});
      return reply(response, 403, { errcode: notAllowed, error: "Your administrator must allow a new recovery key first." }, anyOrigin);
    }
    if (path === "/_account/key-reset" && request.method === "OPTIONS") {
      response.writeHead(204, { ...anyOrigin, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "authorization, content-type" });
      return response.end();
    }
    if (path === "/_account/key-reset" && request.method === "POST") {
      const { userId, deviceId, allowed } = await keyAccess(matrix, bearer(request));
      const code = allowed ? undefined : await askForReset(userId, deviceId);
      return reply(response, 200, { allowed, code }, anyOrigin);
    }
    if (request.method === "GET" && path === "/") return await serveFile(response, "admin.html", "text/html; charset=utf-8");
    if (request.method === "GET" && path === "/admin.js") return await serveFile(response, "admin.js", "text/javascript; charset=utf-8");
    if (request.method === "GET" && path === "/admin.css") return await serveFile(response, "admin.css", "text/css; charset=utf-8");
    if (request.method === "GET" && path === "/preview-icon") {
      const branding = await readFile(join(publicDir, "branding.json"), "utf8").then(JSON.parse).catch(() => ({}));
      const custom = typeof branding.icon === "string" && branding.icon.startsWith("/branding-icon.png");
      const fallback = join(publicDir, "icons", "icon-192.png");
      const bytes = await readFile(custom ? join(publicDir, "branding-icon.png") : fallback).catch(() => readFile(fallback));
      response.writeHead(200, { "Content-Type": "image/png", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
      response.end(bytes);
      return;
    }
    if (request.method === "GET" && path === "/api/public-branding") {
      return reply(response, 200, JSON.parse(await readFile(join(publicDir, "branding.json"), "utf8")));
    }

    if (request.method === "POST" && path === "/api/login") {
      const body = await requestBody(request);
      if (typeof body.username !== "string" || typeof body.password !== "string" || !body.username || !body.password) {
        throw new RequestError(400, "Enter an administrator username and password.");
      }
      const address = clientAddress(request);
      const waitMinutes = loginThrottle(address);
      if (waitMinutes !== null) throw new RequestError(429, `Too many failed sign-ins from this address. Try again in ${waitMinutes} minute(s).`);
      let login;
      try {
        login = await matrix("/_matrix/client/v3/login", null, "POST", {
          type: "m.login.password",
          identifier: { type: "m.id.user", user: body.username },
          password: body.password,
          initial_device_display_name: panelDeviceName,
        }, address);
      } catch (error) {
        if (error instanceof RequestError && [401, 403].includes(error.status)) recordLoginFailure(address);
        throw error;
      }
      if (!login.access_token || !login.user_id) throw new RequestError(502, "Matrix login did not return a session.");
      try {
        const account = await matrix(`/_synapse/admin/v2/users/${encodeURIComponent(login.user_id)}`, login.access_token);
        if (!account.admin) throw new RequestError(403, "This account is not a server administrator.");
      } catch (error) {
        await matrix("/_matrix/client/v3/logout", login.access_token, "POST", {}).catch(() => {});
        throw error;
      }
      loginFailures.delete(address);
      await revokeOldPanelDevices(login);
      const id = randomBytes(32).toString("base64url");
      sessions.set(id, { token: login.access_token, userId: login.user_id, deviceId: login.device_id, lastUsed: Date.now() });
      return reply(response, 200, { userId: login.user_id }, {
        "Set-Cookie": `anomychat_admin=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=1800${request.headers.host === publicHost ? "; Secure" : ""}`,
      });
    }

    if (request.method === "POST" && path === "/api/logout") {
      const id = cookie(request);
      const session = id && sessions.get(id);
      if (id) sessions.delete(id);
      if (session) await matrix("/_matrix/client/v3/logout", session.token, "POST", {}).catch(() => {});
      return reply(response, 200, { ok: true }, { "Set-Cookie": `anomychat_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${request.headers.host === publicHost ? "; Secure" : ""}` });
    }

    const session = await currentSession(request);
    if (request.method === "GET" && path === "/api/me") return reply(response, 200, { userId: session.userId });
    if (request.method === "GET" && path === "/api/password-requests") {
      return reply(response, 200, { requests: passwordRequests.filter((item) => item.state === "pending").reverse() });
    }
    if (request.method === "GET" && path === "/api/key-resets") return reply(response, 200, { requests: await waitingResets() });
    if (request.method === "POST" && ["/api/key-resets/allow", "/api/key-resets/refuse"].includes(path)) {
      const { code } = await requestBody(request);
      const allow = path.endsWith("/allow");
      const userId = (await waitingResets()).find((item) => item.code === code)?.userId;
      if (!userId) throw new RequestError(404, "Request was not found.");
      if (allow) await memberAccount(session, userId);
      await (allow ? allowReset : refuseReset)(code);
      await audit(session.userId, allow ? "allow-key-reset" : "refuse-key-reset", userId);
      return reply(response, 200, { ok: true });
    }
    if (request.method === "POST" && path === "/api/password-requests/dismiss") {
      const body = await requestBody(request);
      const item = passwordRequests.find((entry) => entry.id === body.id && entry.state === "pending");
      if (!item) throw new RequestError(404, "Request was not found.");
      item.state = "dismissed";
      await savePasswordRequests();
      await audit(session.userId, "dismiss-password-request", item.userId);
      return reply(response, 200, { ok: true });
    }
    if (request.method === "POST" && path === "/api/password-requests/reset") {
      const body = await requestBody(request);
      if (typeof body.password !== "string" || body.password.length < 12 || body.password.length > 256) {
        throw new RequestError(400, "Use a temporary password of 12–256 characters.");
      }
      const item = passwordRequests.find((entry) => entry.id === body.id && entry.state === "pending");
      if (!item) throw new RequestError(404, "Request was not found.");
      const serverName = session.userId.split(":").slice(1).join(":");
      if (!item.userId.endsWith(`:${serverName}`) || item.userId === session.userId) throw new RequestError(403, "Choose a local member account.");
      if (resetInProgress.has(item.id)) throw new RequestError(409, "This request is already being handled.");
      resetInProgress.add(item.id);
      try {
        const account = await matrix(`/_synapse/admin/v2/users/${encodeURIComponent(item.userId)}`, session.token);
        if (account.admin || account.deactivated) throw new RequestError(403, "Only active member accounts can be reset here.");
        await matrix(`/_synapse/admin/v1/reset_password/${encodeURIComponent(item.userId)}`, session.token, "POST", { new_password: body.password, logout_devices: true });
        item.state = "completed";
        await savePasswordRequests();
        await audit(session.userId, "reset-password", item.userId);
        return reply(response, 200, { ok: true, userId: item.userId });
      } finally { resetInProgress.delete(item.id); }
    }
    if (request.method === "GET" && path === "/api/branding") {
      return reply(response, 200, JSON.parse(await readFile(join(publicDir, "branding.json"), "utf8")));
    }
    if (request.method === "POST" && path === "/api/branding") {
      const body = await requestBody(request, 750000);
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 40 || /[<>\r\n]/.test(name) || typeof body.accent !== "string" || !/^#[0-9a-fA-F]{6}$/.test(body.accent)) {
        throw new RequestError(400, "Use a name of 1–40 characters and a six-digit color.");
      }
        let icon = "/icons/default.svg";
      if (body.iconData !== undefined) {
        if (typeof body.iconData !== "string" || !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(body.iconData)) {
          throw new RequestError(400, "Upload a PNG icon.");
        }
        const bytes = Buffer.from(body.iconData.slice("data:image/png;base64,".length), "base64");
        if (bytes.length < 24 || bytes.length > 512000 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
          throw new RequestError(400, "PNG icon must be at most 500 KB.");
        }
        for (const folder of new Set([publicDir, distDir])) await writeFile(join(folder, "branding-icon.png"), bytes);
        icon = `/branding-icon.png?v=${Date.now()}`;
      } else {
        const existing = JSON.parse(await readFile(join(publicDir, "branding.json"), "utf8"));
      if (typeof existing.icon === "string" && /^\/branding-icon\.png(?:\?v=\d+)?$/.test(existing.icon)) icon = existing.icon;
      }
      const branding = { name, accent: body.accent, icon };
      const manifest = {
        id: "/", name, short_name: name.slice(0, 16), description: "Private team messaging",
        start_url: "/", scope: "/", display: "standalone",
          background_color: "#f5f3f1", theme_color: body.accent,
          icons: icon.startsWith("/branding-icon.png")
            ? [{ src: icon, sizes: "any", type: "image/png", purpose: "any maskable" }]
            : [{ src: "/icons/default.svg", sizes: "any", type: "image/svg+xml", purpose: "any" }, { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" }, { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }],
      };
      for (const folder of new Set([publicDir, distDir])) {
        await writeFile(join(folder, "branding.json"), JSON.stringify(branding));
        await writeFile(join(folder, "manifest.webmanifest"), JSON.stringify(manifest));
      }
      await audit(session.userId, "update-branding", name);
      return reply(response, 200, branding);
    }
    if (request.method === "GET" && path === "/api/health") return reply(response, 200, await serviceHealth());
    if (request.method === "GET" && path === "/api/users") {
      const users = [];
      let nextToken;
      let total = 0;
      do {
        const query = new URLSearchParams({ limit: "100" });
        if (nextToken) query.set("from", nextToken);
        const data = await matrix(`/_synapse/admin/v3/users?${query}`, session.token);
        users.push(...(data.users || []));
        total = data.total || users.length;
        nextToken = data.next_token;
      } while (nextToken && users.length < 1000);
      // Current Synapse reports suspension in the list. Older versions do not, and
      // then each account needs its own lookup.
      // ponytail: per-user fallback is O(accounts) requests; cache it server-side if
      // an old Synapse ever has to serve a large directory.
      if (!users.some((user) => user.suspended !== undefined)) {
        for (let offset = 0; offset < users.length; offset += 8) {
          await Promise.all(users.slice(offset, offset + 8).map(async (user) => {
            const detail = await matrix(`/_synapse/admin/v2/users/${encodeURIComponent(user.name)}`, session.token);
            user.suspended = detail.suspended ?? false;
          }));
        }
      } else {
        for (const user of users) user.suspended = user.suspended ?? false;
      }
      for (const user of users) user.memberId = memberId(user.name);
      return reply(response, 200, { users, total, truncated: Boolean(nextToken) });
    }
    if (request.method === "GET" && path === "/api/rooms") {
      const rooms = [];
      let nextBatch;
      let total = 0;
      do {
        const query = new URLSearchParams({ limit: "100" });
        if (nextBatch) query.set("from", nextBatch);
        const data = await matrix(`/_synapse/admin/v1/rooms?${query}`, session.token);
        rooms.push(...(data.rooms || []));
        total = data.total_rooms || rooms.length;
        nextBatch = data.next_batch;
      } while (nextBatch && rooms.length < 1000);
      // Most room names are encrypted, so members are what tells rooms apart.
      const unnamed = rooms.filter((room) => !room.name).slice(0, 200);
      for (let offset = 0; offset < unnamed.length; offset += 8) {
        await Promise.all(unnamed.slice(offset, offset + 8).map(async (room) => {
          const { members = [] } = await matrix(`/_synapse/admin/v1/rooms/${encodeURIComponent(room.room_id)}/members`, session.token).catch(() => ({}));
          room.people = members.slice(0, 5);
        }));
      }
      return reply(response, 200, { rooms, total, truncated: Boolean(nextBatch) });
    }
    if (request.method === "GET" && path === "/api/user-details") {
      const userId = new URL(request.url, `http://${request.headers.host}`).searchParams.get("id");
      const serverName = session.userId.split(":").slice(1).join(":");
      if (!userId?.startsWith("@") || !userId.endsWith(`:${serverName}`)) throw new RequestError(400, "Choose a local account.");
      const encoded = encodeURIComponent(userId);
      const [account, joined, devices] = await Promise.all([
        matrix(`/_synapse/admin/v2/users/${encoded}`, session.token),
        matrix(`/_synapse/admin/v1/users/${encoded}/joined_rooms`, session.token),
        matrix(`/_synapse/admin/v2/users/${encoded}/devices`, session.token),
      ]);
      return reply(response, 200, { name: userId, memberId: memberId(userId), displayname: account.displayname, admin: account.admin,
        deactivated: account.deactivated, suspended: account.suspended, joinedRooms: joined.joined_rooms || [],
        devices: (devices.devices || []).map((device) => ({ device_id: device.device_id, display_name: device.display_name, last_seen_ts: device.last_seen_ts })) });
    }
    if (request.method === "GET" && path === "/api/room-details") {
      const roomId = new URL(request.url, `http://${request.headers.host}`).searchParams.get("id");
      if (!roomId?.startsWith("!") || roomId.length > 512) throw new RequestError(400, "Choose a room.");
      const members = await matrix(`/_synapse/admin/v1/rooms/${encodeURIComponent(roomId)}/members`, session.token);
      return reply(response, 200, { roomId, members: members.members || [] });
    }
    if (request.method === "POST" && path === "/api/channels") {
      const body = await requestBody(request);
      const serverName = session.userId.split(":").slice(1).join(":");
      if (!(["province", "announcements"].includes(body.kind)) || typeof body.name !== "string" ||
          !body.name.trim() || body.name.length > 120 || /[<>\r\n]/.test(body.name) ||
          (body.kind === "province" && !provinces.has(body.province)) ||
          !Array.isArray(body.invite) || body.invite.length > 100 ||
          (body.kind === "province" && body.invite.length === 0) ||
          body.invite.some((id) => typeof id !== "string" || !/^@[a-z0-9._=-]{1,64}:.+$/.test(id) || !id.endsWith(`:${serverName}`))) {
        throw new RequestError(400, "Enter a channel name, valid type and province, and up to 100 local Matrix users. A province channel needs at least one invitee, because this account does not stay in it.");
      }
      const announcement = body.kind === "announcements";
      const invite = [...new Set(body.invite)];
      // From room version 12 the creator always has full rights and must not be listed.
      const { capabilities } = await matrix("/_matrix/client/v3/capabilities", session.token);
      const creator = Number(capabilities?.["m.room_versions"]?.default) >= 12 ? {} : { [session.userId]: 100 };
      const created = await matrix("/_matrix/client/v3/createRoom", session.token, "POST", {
        name: body.name.trim(), visibility: "private", preset: "private_chat", invite,
        topic: announcement ? "Company announcements · administrators post" : `Province channel · ${body.province}`,
        // An announcement room keeps the administrator as its only poster. A province
        // channel is handed to its members so the administrator can leave it, because
        // every joined member receives the room's encryption keys.
        power_level_content_override: announcement
          ? { users: creator, users_default: 0,
            events_default: 50, state_default: 50, invite: 50, kick: 50, ban: 50, redact: 50,
            events: { "m.room.encrypted": 50, "m.room.message": 50 } }
          // The first invitee runs the channel, because this account leaves it.
          : { users: { ...creator, [invite[0]]: 100 },
            users_default: 0, events_default: 0, state_default: 50, invite: 50, kick: 50, ban: 50, redact: 50,
            // Members can join the room's call; only moderators can end it.
            events: { "m.room.name": 50, "m.room.power_levels": 100, "m.room.history_visibility": 100, "m.room.canonical_alias": 50,
              "m.room.avatar": 50, "m.room.tombstone": 100, "m.room.server_acl": 100, "m.room.encryption": 100,
              "m.room.join_rules": 100, "m.room.guest_access": 100, "org.matrix.msc3401.call": 50, "org.matrix.msc3401.call.member": 0 } },
        initial_state: [
          { type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2", rotation_period_ms: 86400000, rotation_period_msgs: 50 } },
          { type: "org.matrix.msc3401.call", state_key: randomUUID(), content: { "m.intent": "m.room", "m.type": "m.video", "io.element.ptt": false, dataChannelsEnabled: false } },
          { type: "org.anomychat.room", state_key: "", content: { kind: body.kind, ...(announcement ? {} : { province: body.province }) } },
        ],
      });
      await audit(session.userId, "create-channel", `${created.room_id} / ${body.kind}`);
      // Every joined member receives the room's encryption keys, so this account
      // leaves the channels it does not have to post in.
      let adminJoined = true;
      if (!announcement) {
        try {
          await matrix(`/_matrix/client/v3/rooms/${encodeURIComponent(created.room_id)}/leave`, session.token, "POST", {});
          adminJoined = false;
        } catch (error) {
          console.error("Could not leave the created channel", error);
        }
        if (!adminJoined) {
          await matrix(`/_matrix/client/v3/rooms/${encodeURIComponent(created.room_id)}/forget`, session.token, "POST", {})
            .catch((error) => console.error("Left the created channel but could not forget it", error));
        }
      }
      return reply(response, 201, { roomId: created.room_id, adminJoined });
    }
    if (request.method === "GET" && path === "/api/audit") {
      const contents = await readFile(auditPath, "utf8").catch((error) => {
        if (error.code === "ENOENT") return "";
        throw error;
      });
      const entries = contents.trim().split("\n").filter(Boolean).slice(-200).reverse().flatMap((line) => {
        try { return [JSON.parse(line)]; } catch { return []; }
      });
      return reply(response, 200, { entries });
    }
    if (request.method === "POST" && path === "/api/revoke-device") {
      const body = await requestBody(request);
      const serverName = session.userId.split(":").slice(1).join(":");
      if (typeof body.userId !== "string" || !body.userId.startsWith("@") || !body.userId.endsWith(`:${serverName}`) ||
          typeof body.deviceId !== "string" || !/^[A-Za-z0-9._=-]{1,255}$/.test(body.deviceId)) {
        throw new RequestError(400, "Choose a local account and device.");
      }
      if (body.userId === session.userId) throw new RequestError(403, "You cannot revoke the device used for this admin account here.");
      const account = await matrix(`/_synapse/admin/v2/users/${encodeURIComponent(body.userId)}`, session.token);
      if (account.admin) throw new RequestError(403, "Administrator devices cannot be revoked here.");
      const devices = await matrix(`/_synapse/admin/v2/users/${encodeURIComponent(body.userId)}/devices`, session.token);
      if (!(devices.devices || []).some((device) => device.device_id === body.deviceId)) throw new RequestError(404, "Device was not found.");
      await matrix(`/_synapse/admin/v2/users/${encodeURIComponent(body.userId)}/devices/${encodeURIComponent(body.deviceId)}`, session.token, "DELETE");
      await audit(session.userId, "revoke-device", `${body.userId} / ${body.deviceId}`);
      return reply(response, 200, { ok: true });
    }
    if (request.method === "POST" && path === "/api/users") {
      const body = await requestBody(request);
      if (typeof body.username !== "string" || !/^[a-z0-9._=-]{1,64}$/.test(body.username) ||
          typeof body.password !== "string" || body.password.length < 12 || body.password.length > 256) {
        throw new RequestError(400, "Use a lowercase username and a password of 12–256 characters.");
      }
      const serverName = session.userId.split(":").slice(1).join(":");
      const userId = `@${body.username}:${serverName}`;
      const userPath = `/_synapse/admin/v2/users/${encodeURIComponent(userId)}`;
      try {
        const existing = await matrix(userPath, session.token);
        throw new RequestError(409, existing.deactivated ? "This username belonged to a deleted account and cannot be used again." : "This username is already taken.");
      } catch (error) {
        if (!(error instanceof RequestError) || error.status !== 404) throw error;
      }
      await matrix(userPath, session.token, "PUT", { password: body.password, admin: false, deactivated: false });
      await audit(session.userId, "create-account", userId);
      return reply(response, 201, { userId });
    }
    if (request.method === "POST" && path === "/api/delete-user") {
      const body = await requestBody(request);
      const account = await memberAccount(session, body.userId);
      if (account.deactivated) throw new RequestError(409, "This account is already deleted.");
      const encoded = encodeURIComponent(body.userId);
      // Files first: afterwards a retry would be refused because the account is gone.
      if (body.files === true) {
        let left = true;
        for (let round = 0; round < 100 && left; round++) {
          const { deleted_media: deleted = [] } = await matrix(`/_synapse/admin/v1/users/${encoded}/media?limit=100`, session.token, "DELETE");
          left = deleted.length >= 100;
        }
        if (left) throw new RequestError(409, "This person has very many files. The first part is deleted, and the account still exists. Press Delete again to continue.");
      }
      await matrix(`/_synapse/admin/v1/deactivate/${encoded}`, session.token, "POST", { erase: true });
      for (const item of passwordRequests) if (item.userId === body.userId && item.state === "pending") item.state = "dismissed";
      await savePasswordRequests();
      await audit(session.userId, body.files === true ? "delete-account-and-files" : "delete-account", body.userId);
      return reply(response, 200, { ok: true });
    }
    if (request.method === "POST" && path === "/api/delete-room") {
      const body = await requestBody(request);
      if (typeof body.roomId !== "string" || !body.roomId.startsWith("!") || body.roomId.length > 512) throw new RequestError(400, "Choose a room.");
      const roomPath = `/_synapse/admin/v1/rooms/${encodeURIComponent(body.roomId)}`;
      const room = await matrix(roomPath, session.token);
      const { delete_id: id } = await matrix(roomPath.replace("/v1/", "/v2/"), session.token, "DELETE", { block: true, purge: true });
      await audit(session.userId, "delete-room", `${body.roomId} / ${room.name || "unnamed"}`);
      let status = "active";
      for (let round = 0; round < 40 && !["complete", "failed"].includes(status); round++) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        // The deletion goes on even if asking about it fails.
        ({ status } = await matrix(`/_synapse/admin/v2/rooms/delete_status/${encodeURIComponent(id)}`, session.token).catch(() => ({ status })));
      }
      if (status === "failed") throw new RequestError(502, "The server could not finish deleting this room. Try again.");
      return reply(response, 200, { ok: true, finished: status === "complete" });
    }
    if (request.method === "POST" && path === "/api/suspend") {
      const body = await requestBody(request);
      if (typeof body.suspend !== "boolean") throw new RequestError(400, "Choose a suspension state.");
      await memberAccount(session, body.userId);
      await matrix(`/_synapse/admin/v1/suspend/${encodeURIComponent(body.userId)}`, session.token, "PUT", { suspend: body.suspend });
      await audit(session.userId, body.suspend ? "suspend-account" : "unsuspend-account", body.userId);
      return reply(response, 200, { ok: true });
    }
    throw new RequestError(404, "Not found.");
  } catch (error) {
    const status = error instanceof RequestError ? error.status : 500;
    if (status === 500) console.error("Admin request failed", request.method, request.url, error);
    const message = error instanceof RequestError ? error.message : "Admin service failed. Check Docker and try again.";
    reply(response, status, { error: message });
  }
});

setInterval(() => {
  for (const [id, session] of sessions) {
    if (Date.now() - session.lastUsed > sessionLifetimeMs) {
      sessions.delete(id);
      void matrix("/_matrix/client/v3/logout", session.token, "POST", {}).catch(() => {});
    }
  }
}, 60000).unref();

// A restart must not leave administrator tokens working.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, async () => {
    server.close();
    await Promise.allSettled([...sessions.values()].map((session) => matrix("/_matrix/client/v3/logout", session.token, "POST", {})));
    process.exit(0);
  });
}

server.listen(port, process.env.ADMIN_LISTEN_HOST || "127.0.0.1", () => {
  process.stdout.write(`Admin panel listening on port ${port}.\n`);
});
