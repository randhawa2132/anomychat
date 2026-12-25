const $ = (id) => document.getElementById(id);
$("messenger-link").href = location.hostname.startsWith("admin.")
  ? `${location.protocol}//${location.hostname.slice(6)}/`
  : "http://127.0.0.1:5173/";
let ownUserId = "";
let users = [];
let rooms = [];
let noticeTimer;

function notice(message, error = false) {
  clearTimeout(noticeTimer);
  $("notice").textContent = message;
  $("notice").classList.toggle("error", error);
  // Opening it again puts it above any window.
  $("notice").hidePopover();
  $("notice").showPopover();
  noticeTimer = setTimeout(() => $("notice").hidePopover(), error ? 9000 : 5000);
}

function make(tag, className = "", text = "") {
  const item = document.createElement(tag);
  item.className = className;
  item.textContent = text;
  return item;
}

function button(text, className, run) {
  const item = make("button", className, text);
  item.type = "button";
  item.addEventListener("click", () => busy(item, run));
  return item;
}

/** Runs an action with its button switched off, and shows what went wrong. */
async function busy(item, run) {
  item.disabled = true;
  try { await run(); }
  catch (error) { notice(error.message, true); }
  finally { item.disabled = false; }
}

async function api(path, body) {
  const response = await fetch(path, body === undefined ? { credentials: "same-origin" } : {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  // A proxy error page is not JSON, so report its status instead.
  const data = await response.json().catch(() => null);
  if (response.status === 401 && ownUserId) location.replace("/");
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status}).`);
  if (!data) throw new Error("The admin service returned an unexpected response.");
  return data;
}

const millis = (value) => typeof value === "string" ? Date.parse(value) : value < 1e11 ? value * 1000 : value;
function when(value) {
  const at = millis(value);
  if (!(at > 0)) return "Never";
  const minutes = Math.floor((Date.now() - at) / 60000);
  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} h ago`;
  return new Date(at).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}
const username = (userId) => userId.slice(1).split(":")[0];
const personName = (user) => user.displayname || username(user.name);
const roomName = (room) => {
  if (room.name) return room.name;
  const people = (room.people || []).slice(0, 4).map((id) => personName(users.find((user) => user.name === id) || { name: id }));
  const more = (room.joined_members || 0) - people.length;
  return people.length ? `${people.join(", ")}${more > 0 ? ` and ${more} more` : ""}` : room.joined_members ? `Private room (${room.joined_members} ${room.joined_members === 1 ? "member" : "members"})` : "Empty room";
};

/** Asks before something serious. With a word, it has to be typed. Resolves to null when cancelled. */
function ask({ title, text, action, word = "", option = "" }) {
  const dialog = $("confirm");
  const form = $("confirm-form");
  form.reset();
  $("confirm-title").textContent = title;
  $("confirm-text").textContent = text;
  $("confirm-option").hidden = !option;
  $("confirm-option").querySelector("span").textContent = option;
  $("confirm-word").hidden = !word;
  $("confirm-word").querySelector("span").textContent = `Type ${word} to confirm`;
  const submit = form.querySelector("[type=submit]");
  submit.textContent = action;
  const check = () => { submit.disabled = Boolean(word) && form.elements.word.value.trim() !== word; };
  check();
  form.elements.word.oninput = check;
  dialog.showModal();
  if (word) form.elements.word.focus();
  return new Promise((resolve) => {
    let result = null;
    form.onsubmit = (event) => { event.preventDefault(); result = { option: form.elements.option.checked }; dialog.close(); };
    dialog.onclose = () => resolve(result);
  });
}

function showTab(name) {
  const tab = document.querySelector(`nav [data-tab="${CSS.escape(name)}"]`) ? name : "overview";
  for (const item of document.querySelectorAll("nav [data-tab]")) {
    if (item.dataset.tab === tab) item.setAttribute("aria-current", "page"); else item.removeAttribute("aria-current");
  }
  for (const view of document.querySelectorAll("[data-view]")) view.hidden = view.dataset.view !== tab;
}

function openDetails(title, ...content) {
  $("details-title").textContent = title;
  $("details-body").replaceChildren(...content);
  if (!$("details").open) $("details").showModal();
}

function listItem(face, title, below, side, open) {
  const item = make(open ? "button" : "div", "item");
  if (open) { item.type = "button"; item.addEventListener("click", () => busy(item, open)); }
  const main = make("span", "main");
  main.append(make("strong", "", title), below);
  const end = make("span", "side");
  end.append(...side);
  item.append(...(face ? [make("span", "face", face)] : []), main, end);
  return item;
}

function fill(id, items, empty) {
  $(id).replaceChildren(...(items.length ? items : [make("p", "empty", empty)]));
}

function renderUsers() {
  const search = $("user-search").value.trim().toLowerCase();
  const filter = $("user-filter").value;
  const shown = users.filter((user) => (filter === "deleted" ? user.deactivated : !user.deactivated && (filter === "current" || user.suspended))
    && `${user.name} ${user.displayname || ""} ${user.memberId} ${user.memberId.replace("-", "")}`.toLowerCase().includes(search));
  fill("users", shown.map((user) => {
    const below = make("small", "", `${user.name} · `);
    below.append(make("code", "", user.memberId));
    const tag = user.deactivated ? make("span", "tag bad", "Deleted") : user.suspended ? make("span", "tag bad", "Suspended") : user.admin ? make("span", "tag", "Admin") : null;
    return listItem(personName(user)[0], personName(user), below, tag ? [tag] : [when(user.last_seen_ts)], () => openUser(user));
  }), search ? "Nobody matches." : filter === "current" ? "No people yet." : "Nobody here.");
}

async function openUser(user) {
  const info = await api(`/api/user-details?id=${encodeURIComponent(user.name)}`);
  const id = make("p");
  id.append(`${user.name} · ID `, make("code", "", info.memberId));
  const canChange = !info.admin && !info.deactivated && info.name !== ownUserId;
  const content = [id, make("small", "", `Created ${when(user.creation_ts)} · last seen ${when(user.last_seen_ts)}`)];
  if (!info.deactivated) {
    content.push(make("h3", "", `Devices (${info.devices.length})`), ...info.devices.map((device) => {
      const name = device.display_name || device.device_id;
      return listItem("", name, make("small", "", `Last seen ${when(device.last_seen_ts)}`), canChange ? [button("Sign out", "secondary", async () => {
        if (!await ask({ title: `Sign out ${name}?`, text: `${personName(user)} needs their recovery key to read old messages on that device again.`, action: "Sign out" })) return;
        await api("/api/revoke-device", { userId: info.name, deviceId: device.device_id });
        notice(`${name} is signed out.`);
        await openUser(user);
      })] : []);
    }));
    content.push(make("h3", "", `Rooms (${info.joinedRooms.length})`), ...info.joinedRooms.map((roomId) => {
      const room = rooms.find((item) => item.room_id === roomId);
      return listItem("", room ? roomName(room) : roomId, make("small", "", room ? `${room.joined_members || 0} members` : ""), []);
    }));
  }
  if (canChange) {
    const actions = make("div", "actions");
    actions.append(button(info.suspended ? "Let back in" : "Suspend", "secondary", async () => {
      const suspend = !info.suspended;
      if (suspend && !await ask({ title: `Suspend ${personName(user)}?`, text: "They can no longer send messages or join rooms. You can undo this at any time.", action: "Suspend" })) return;
      await api("/api/suspend", { userId: info.name, suspend });
      $("details").close();
      notice(`${personName(user)} is ${suspend ? "suspended" : "active again"}.`);
      await refresh();
    }), button("Delete person", "warn", () => deleteUser(user)));
    content.push(actions);
  }
  openDetails(personName(user), ...content);
}

async function deleteUser(user) {
  const answer = await ask({
    title: `Delete ${personName(user)}?`,
    text: "This cannot be undone. They are signed out everywhere and leave every room. Messages they already sent stay with the people who received them.\n\nThe username can never be used again.",
    option: "Also delete the photos and files they sent", action: "Delete person", word: username(user.name),
  });
  if (!answer) return;
  await api("/api/delete-user", { userId: user.name, files: answer.option });
  $("details").close();
  notice(`${personName(user)} is deleted.`);
  await refresh();
}

function renderRooms() {
  const search = $("room-search").value.trim().toLowerCase();
  const shown = rooms.filter((room) => `${roomName(room)} ${room.room_id}`.toLowerCase().includes(search));
  fill("rooms", shown.map((room) => {
    const count = room.joined_members || 0;
    const below = make("small", "", `${count} ${count === 1 ? "member" : "members"}${room.name ? "" : " · name is encrypted"}`);
    const tags = [...(room.encryption ? [] : [make("span", "tag bad", "Not encrypted")]), ...(room.public ? [make("span", "tag bad", "Public")] : [])];
    return listItem("#", roomName(room), below, tags, () => openRoom(room));
  }), search ? "No room matches." : "No rooms yet.");
}

async function openRoom(room) {
  const { members } = await api(`/api/room-details?id=${encodeURIComponent(room.room_id)}`);
  const actions = make("div", "actions");
  actions.append(button("Delete room", "warn", async () => {
    const typed = room.name?.trim() || room.room_id.slice(1, 7);
    if (!await ask({ title: `Delete ${roomName(room)}?`, text: `This cannot be undone. Everyone is removed and all its messages are erased from the server.\n\nRoom ID: ${room.room_id}`, action: "Delete room", word: typed })) return;
    const result = await api("/api/delete-room", { roomId: room.room_id });
    $("details").close();
    notice(result.finished ? `${roomName(room)} is deleted.` : `${roomName(room)} is still being deleted. Large rooms take a few minutes.`);
    await refresh();
  }));
  openDetails(roomName(room), make("small", "", room.room_id), make("h3", "", `Members (${members.length})`), ...members.map((id) => {
    const user = users.find((item) => item.name === id);
    return listItem((user ? personName(user) : username(id))[0], user ? personName(user) : username(id), make("small", "", id), []);
  }), actions);
}

function renderRequests(requests, keyResets) {
  const waiting = requests.length + keyResets.length;
  $("request-count").textContent = waiting || "";
  $("request-count").className = waiting ? "waiting" : "";
  const decide = async (choice, { userId, code }) => {
    await api(`/api/key-resets/${choice}`, { code });
    notice(choice === "allow" ? `${username(userId)} can make a new key in the next 24 hours.` : `Refused ${username(userId)}.`);
    await refresh();
  };
  fill("key-resets", keyResets.map((request) => listItem(username(request.userId)[0], username(request.userId), make("small", "", `Code ${request.code} · asked ${when(request.at)}`), [
    button("Allow", "", () => decide("allow", request)),
    " ",
    button("Refuse", "secondary", () => decide("refuse", request)),
  ])), "Nobody is waiting.");
  fill("password-requests", requests.map((request) => listItem(username(request.userId)[0], username(request.userId), make("small", "", `Asked ${when(request.at)}`), [
    button("Reset", "", () => resetPassword(request)),
    " ",
    button("Dismiss", "secondary", async () => { await api("/api/password-requests/dismiss", { id: request.id }); await refresh(); }),
  ])), "Nobody is waiting for help.");
}

function resetPassword(request) {
  const form = make("form");
  const label = make("label", "", "Temporary password (at least 12 characters)");
  const input = make("input");
  Object.assign(input, { type: "password", autocomplete: "new-password", minLength: 12, maxLength: 256, required: true });
  label.append(input);
  const submit = make("button", "", "Reset and sign out devices");
  form.append(make("p", "hint", "Write the password down first, then give it to them privately."), label, submit);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void busy(submit, async () => {
      await api("/api/password-requests/reset", { id: request.id, password: input.value });
      $("details").close();
      notice(`Password reset for ${username(request.userId)}.`);
      await refresh();
    });
  });
  openDetails(`Reset ${username(request.userId)}`, form);
  input.focus();
}

const actionNames = {
  "create-account": "Created account", "delete-account": "Deleted account", "delete-account-and-files": "Deleted account and files", "suspend-account": "Suspended", "unsuspend-account": "Let back in",
  "revoke-device": "Signed out device", "reset-password": "Reset password", "dismiss-password-request": "Dismissed password request",
  "allow-key-reset": "Allowed a new recovery key", "refuse-key-reset": "Refused a new recovery key",
  "create-channel": "Created channel", "delete-room": "Deleted room", "update-branding": "Changed name or icon",
};
function renderAudit(entries) {
  fill("audit-entries", entries.map((entry) => listItem("", actionNames[entry.action] || entry.action || "Unknown", make("small", "", entry.target || ""), [`${username(entry.actor || "@unknown:")} · ${when(entry.at)}`])), "Nothing yet.");
}

function applyBranding(branding) {
  if (typeof branding?.name !== "string") return;
  $("admin-title").textContent = $("branding-name-preview").textContent = branding.name;
  document.title = `${branding.name} admin`;
  for (const image of document.querySelectorAll(".logo")) image.src = `/preview-icon?v=${encodeURIComponent(branding.icon || "")}`;
}

async function refresh() {
  const [health, accounts, roomData, branding, audit, help, keyResets] = await Promise.all(
    ["health", "users", "rooms", "branding", "audit", "password-requests", "key-resets"].map((name) => api(`/api/${name}`)),
  );
  users = accounts.users;
  rooms = roomData.rooms;
  const current = users.filter((user) => !user.deactivated);
  $("user-count").textContent = $("metric-users").textContent = String(current.length);
  $("room-count").textContent = $("metric-rooms").textContent = String(roomData.total);
  $("metric-active").textContent = String(current.filter((user) => user.last_seen_ts && Date.now() - millis(user.last_seen_ts) < 86400000).length);
  $("metric-encrypted").textContent = `${rooms.filter((room) => room.encryption).length} of ${rooms.length}`;
  $("services").replaceChildren(make("li", "", `Chat server: ${health.matrix}`), ...health.containers.map((item) => make("li", "", `${item.service}: ${item.state}${item.health ? ` (${item.health})` : ""}`)));
  if (accounts.truncated || roomData.truncated) notice("Only the first 1,000 people or rooms are shown.");
  // Keep a name that is being edited.
  if (!$("branding-form").contains(document.activeElement)) {
    $("branding-form").elements.name.value = branding.name;
    $("branding-form").elements.accent.value = branding.accent;
  }
  applyBranding(branding);
  renderUsers();
  renderRooms();
  renderAudit(audit.entries);
  renderRequests(help.requests, keyResets.requests);
}

async function signedIn(userId) {
  ownUserId = userId;
  $("admin-name").textContent = userId;
  $("login").hidden = true;
  $("dashboard").hidden = false;
  showTab(location.hash.slice(1));
  await refresh();
}

function onSubmit(id, run) {
  $(id).addEventListener("submit", (event) => {
    event.preventDefault();
    void busy(event.target.querySelector("[type=submit]"), () => run(event.target));
  });
}

onSubmit("login-form", async (form) => {
  const result = await api("/api/login", { username: form.elements.username.value, password: form.elements.password.value });
  form.elements.password.value = "";
  await signedIn(result.userId);
});

onSubmit("create-form", async (form) => {
  const result = await api("/api/users", { username: form.elements.username.value, password: form.elements.password.value });
  form.reset();
  $("user-dialog").close();
  notice(`${username(result.userId)} is created. Give them the password privately.`);
  await refresh();
});

function channelKind() {
  const form = $("channel-form");
  const province = form.elements.kind.value === "province";
  $("province-field").hidden = !province;
  form.elements.invite.required = province;
  $("channel-hint").textContent = province
    ? "The first person runs the channel. You leave it, so you cannot read it."
    : "Only administrators can post. You stay in the channel to do so.";
}
onSubmit("channel-form", async (form) => {
  const announcement = form.elements.kind.value === "announcements";
  const server = ownUserId.slice(ownUserId.indexOf(":"));
  const result = await api("/api/channels", {
    name: form.elements.name.value, kind: form.elements.kind.value, province: form.elements.province.value,
    invite: form.elements.invite.value.split(",").map((value) => value.trim()).filter(Boolean).map((value) => value.includes(":") ? value : `@${value.replace(/^@/, "")}${server}`),
  });
  const stuck = result.adminJoined && !announcement;
  form.reset();
  channelKind();
  $("room-dialog").close();
  notice(stuck ? "The channel is created, but your account could not leave it and can still read it. Leave it from the messenger." : "The channel is created and people are invited.", stuck);
  await refresh();
});

onSubmit("branding-form", async (form) => {
  const file = form.elements.icon.files[0];
  if (file && (file.type !== "image/png" || file.size > 512000)) throw new Error("Choose a PNG icon smaller than 500 KB.");
  const body = { name: form.elements.name.value, accent: form.elements.accent.value };
  if (file) body.iconData = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Could not read the icon."));
    reader.readAsDataURL(file);
  });
  applyBranding(await api("/api/branding", body));
  form.elements.icon.value = "";
  notice("Saved. The messenger updates within 15 seconds.");
});

for (const item of document.querySelectorAll("nav [data-tab]")) item.addEventListener("click", () => { location.hash = item.dataset.tab; });
window.addEventListener("hashchange", () => showTab(location.hash.slice(1)));
for (const item of document.querySelectorAll("[data-close]")) item.addEventListener("click", () => item.closest("dialog").close());
$("reset-palette").addEventListener("click", () => { $("branding-form").elements.accent.value = "#d39e80"; });
$("logout").addEventListener("click", async () => {
  await api("/api/logout", {}).catch(() => {});
  // Clears every name, room and log entry from the page.
  location.replace("/");
});
$("add-user").addEventListener("click", () => $("user-dialog").showModal());
$("add-room").addEventListener("click", () => $("room-dialog").showModal());
$("channel-form").elements.kind.addEventListener("change", channelKind);
$("user-search").addEventListener("input", renderUsers);
$("user-filter").addEventListener("change", renderUsers);
$("room-search").addEventListener("input", renderRooms);
$("details-close").addEventListener("click", () => $("details").close());
$("details").addEventListener("close", () => $("details-body").replaceChildren());
// Coming back to the page shows what changed meanwhile.
document.addEventListener("visibilitychange", () => { if (!document.hidden && ownUserId) void refresh().catch(() => {}); });

channelKind();
api("/api/public-branding").then(applyBranding).catch(() => {});
api("/api/me").then((result) => signedIn(result.userId)).catch(() => {});
