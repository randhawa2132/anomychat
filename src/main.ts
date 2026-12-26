import "./older-browsers";
import * as sdk from "matrix-js-sdk";
import { version as appVersion } from "../package.json";
import { ClientEvent, ConnectionError, Direction, EventStatus, HttpApiEvent, MatrixEventEvent, PushRuleActionName, RoomEvent, RoomMemberEvent, UserEvent, type MatrixClient, type MatrixEvent, type Room } from "matrix-js-sdk";
// The SDK does not re-export its crypto, WebRTC or message-content types from the
// package root, so those paths stay deep. matrix-js-sdk is pinned to an exact
// version in package.json because these are internal paths.
import { decodeRecoveryKey } from "matrix-js-sdk/lib/crypto-api/recovery-key";
import { deriveRecoveryKeyFromPassphrase } from "matrix-js-sdk/lib/crypto-api/key-passphrase";
import { CryptoEvent, OnlySignedDevicesIsolationMode, VerificationPhase, VerificationRequestEvent, VerifierEvent, type ShowSasCallbacks, type VerificationRequest, type Verifier } from "matrix-js-sdk/lib/crypto-api";
import { Method } from "matrix-js-sdk/lib/http-api/method";
import { CallFeedEvent } from "matrix-js-sdk/lib/webrtc/callFeed";
import { CallErrorCode, CallParty, CallState } from "matrix-js-sdk/lib/webrtc/call";
import { CallEventHandlerEvent } from "matrix-js-sdk/lib/webrtc/callEventHandler";
import { GroupCallEventHandlerEvent } from "matrix-js-sdk/lib/webrtc/groupCallEventHandler";
import { memberLine, notConnected, callLog, dayName, groupCallLog, groupCalls, timeAgo, unreadIn, type CallRecord, type Capture, type Unread } from "./activity";
import { callControl, icon, updateCallControl, withIcon, type IconName } from "./icons";
import { syncFetch, syncNow } from "./wake";
import { flipButton, mirrorOwn, noPlaceholder, resetCamera } from "./camera";
import { canShrink, onShrink, openCallWindow, shrink, smallCallShown } from "./call-window";
import { joinLink, readJoinLink, type JoinLink } from "./join-link";
import { memberId } from "./member-id";
import { dropSavedRoom, savedChats, savedChatsName, startWithoutWaiting } from "./saved-chats";
import { dropPicture, forgetKept, keepPicture, keptPicture, loadKept, saveKeptSoon } from "./kept-details";
import type { Ref } from "./refs";
import { claimTab, useHere } from "./one-tab";
import { lockState, onAndroid, resetSpeaker, setLock, speakerButton } from "./phone";
import { preparePhoto } from "./image";
import { openSavedFile, saveFile, savesWithApp } from "./files";
import { addMessageGestures, openMessageMenu, type MenuItem, onMessageReleased, touchingMessage } from "./message-menu";
import { askLater, checkForUpdate, installUpdate, shouldAsk, updatesAvailable } from "./updates";
import { addCall, callConnected, callsChanged, callTime, canTakeAnotherCall, holdForCall, maxOpenCalls, onCallsChanged, openCalls, otherCall, phoneCallChanged, removeCall, setHold, swapCalls, type LiveCall } from "./calls";
import { allowCallsInRoom, callEventLevels, callLevelsOutdated, groupCallPeople, groupCallState, groupCallStartedBy, GroupCallEvent, inGroupCall, joiningGroupCall, joinGroupCall, leaveGroupCall, maxGroupCallSize, roomAllowsCalls } from "./group-call";
import type { RoomMessageEventContent } from "matrix-js-sdk/lib/@types/events";
import { Capacitor, SystemBars, SystemBarsStyle } from "@capacitor/core";
import { captureKind, captureText, isCaptureShortcut, type CaptureKind } from "./capture";
import { changedIdentities, acceptIdentity, requireKnownIdentities } from "./identity";
import { keyResetAllowed, recoveryLoss, replaceRecoveryKey, type RecoveryLoss } from "./recovery";
import { bothKeys, flag, key as customKey, localName, migrateStorage, storageKey } from "./events";
import { linkParts } from "./links";
import { addPending, dropPending, duePending } from "./expiry";
import { decryptMedia, encryptMedia, mediaProof, sameOriginMediaUrl, type EncryptedMedia } from "./media";
import { alertPreferencesChanged, disableWebPush, enableWebPush, forgetDeviceAlerts, refreshWebPush, ringDeclined, ringRoom, sendWebPushTest, unsubscribeLocalWebPush, webPushAvailable, webPushEnabled } from "./notifications";
import { showNativeCall, clearNativeAlerts, disableNativePush, enableNativePush, fullScreenCallsBlocked, nativePushAvailable, nativePushEnabled, onNativeAlertAction, openFullScreenSettings, roomForAlias, saveAlertNames, sendNativePushTest, setNativePushOptOut, startNativePush, stopNativeRinging, takeOverRinging, onCallOnly, isCallOnly, showCallOnly, unlockChats } from "./native-notifications";
import { changeMatrixPassword } from "./password";
import { absorbPrivateMeta, answerNameRequest, askForName, clearPrivateMeta, isGroup, keepRoomName, loadPrivateMeta, metaChange, migratePlaintextMeta, nameMissing, ownNameSaved, privatePersonName, privateRoomName, privateTopic, roomKind, roomKindType, roomTitle, sendOwnName, sendRoomMeta, skipMetaMigration, waitForEncryptedRoom, welcomeNewMember } from "./private-meta";
import { forgetOwnDetails, ownDetailsType, shareOwnDetails, shareSoon } from "./own-details";
import { primeRingtone, ringtoneEnabled, setRingtoneEnabled, startRingtone, stopRingtone } from "./ringtone";
import { absorbNearby, nearbyOnline, sendNearby, startNearby, stopNearby } from "./nearby";
import { nearbyBubbles, nearbyCard } from "./nearby-ui";
import { sweepNearby } from "./nearby-log";
import "./style.css";

// Must run before anything reads stored preferences below.
try { migrateStorage(localStorage); } catch { /* Private browsing can block storage entirely. */ }

type SavedSession = {
  baseUrl: string;
  userId: string;
  accessToken: string;
  deviceId: string;
  cryptoStorePrefix?: string;
};

const sessionKey = storageKey("session-v1");
const notificationsKey = storageKey("notifications-v1");
const notificationsSeenKey = (userId: string) => `${storageKey("notifications-seen-v1")}:${userId}`;
const themeKey = storageKey("theme-v1");
const viewedOnceKey = (userId: string) => `${storageKey("viewed-v1")}:${userId}`;
const viewedOnceLimit = 500;
const reactionType = customKey("reaction");
const profilePictureAccountData = customKey("profile_picture");
const pinnedRoomsAccountData = customKey("pinned_rooms");
const starredMessagesAccountData = customKey("starred_messages");
const roomWallpapersAccountData = customKey("room_wallpapers");
const mutesAccountData = customKey("mutes");
const wallpaperChoices = ["default", "clay", "paper", "slate", "midnight"] as const;
type WallpaperChoice = typeof wallpaperChoices[number];
type RoomWallpaper = WallpaperChoice | `#${string}`;
type StarredMessage = { roomId: string; eventId: string };
const maxMediaBytes = 100 * 1024 * 1024;
const maxVoiceBytes = 20 * 1024 * 1024;
const configuredBaseUrl = import.meta.env.VITE_MATRIX_BASE_URL || (Capacitor.isNativePlatform()
  ? ""
  : ["localhost", "127.0.0.1"].includes(location.hostname) ? "http://localhost:8008" : location.origin);
const root = document.querySelector<HTMLDivElement>("#app");
if (!root) throw new Error("App root is missing");
document.addEventListener("pointerdown", primeRingtone, { once: true, capture: true });
document.addEventListener("keydown", primeRingtone, { once: true, capture: true });

let client: MatrixClient | null = null;
let activeRoomId: string | null = null;
/** Set by a password sign-in so the recovery prompt opens once, not on every reload. */
let offerRecoveryAfterLogin = false;
let activeSection: "chats" | "notifications" | "calls" | "settings" = "chats";
let currentSession: SavedSession | null = null;
let brandName = "Messenger";
let brandIcon = "/icons/default.svg";
let brandAccent = "#d39e80";
let themePreference = localStorage.getItem(themeKey) || "system";
let pendingProfilePicture: File | null = null;
let pendingProfileUrl: string | null = null;
let pinnedRoomIds: string[] = [];
let starredMessages: StarredMessage[] = [];
let roomWallpapers: Record<string, RoomWallpaper> = {};
let notificationsSeenAt = 0;
let pushFeedbackText = "";
let sdkRenderQueued = false;
let sdkRenderPending = false;
onMessageReleased(() => { if (sdkRenderPending) setTimeout(renderFromSync); });
/** Redrawing would take the text cursor away from a search box. */
function inSearchBox(node: Element | null): boolean {
  return ["Search messages", "Search rooms"].includes(node?.getAttribute("aria-label") ?? "");
}
root.addEventListener("focusout", (event) => {
  if (!inSearchBox(event.target as Element) || !sdkRenderPending) return;
  requestAnimationFrame(() => {
    if (!sdkRenderPending || activeSection === "settings" || inSearchBox(document.activeElement)) return;
    sdkRenderPending = false;
    renderApp();
  });
}, true);
function fillRoomList(roomList: HTMLElement): void {
  if (!client || !currentSession) return;
  const scrolled = roomList.scrollTop;
  roomList.replaceChildren();
  const rooms = client.getRooms()
    .filter((room) => room.getMyMembership() === "join" || room.getMyMembership() === "invite" && !blocked(invitedBy(room)))
    .sort((a, b) => Number(pinnedRoomIds.includes(b.roomId)) - Number(pinnedRoomIds.includes(a.roomId)) || b.getLastActiveTimestamp() - a.getLastActiveTimestamp());
  for (const room of rooms) {
    const row = element("button", `room-row${room.roomId === activeRoomId ? " selected" : ""}`);
    row.type = "button";
    row.dataset.roomName = roomTitle(room, currentSession.userId).toLocaleLowerCase();
    row.hidden = !row.dataset.roomName.includes(searchText());
    const selfId = currentSession.userId;
    row.append(roomAvatar(room, isGroupRoom(room) ? undefined : onlyOther(room)));
    const text = element("span", "room-text");
    const unread = room.getMyMembership() === "join" ? unreadMessages(room, selfId)?.count ?? 0 : 0;
    const category = roomType(room) === "province" ? "Province channel" : roomType(room) === "announcements" ? "Announcements" : isGroupRoom(room) ? "Encrypted group" : "Encrypted chat";
    const last = room.getMyMembership() === "join" ? lastMessage(room) : null;
    text.append(element("strong", "", roomTitle(room, currentSession.userId)), element("small", "", room.getMyMembership() === "invite" ? "Invitation" : last?.text ?? (room.hasEncryptionStateEvent() ? category : "Unencrypted room")));
    const side = element("span", "room-side");
    if (last) side.append(element("time", "", shortTime(last.at)));
    if (unread) { const badge = element("span", "room-badge", String(Math.min(unread, 99))); badge.ariaLabel = `${unread} unread`; side.append(badge); }
    row.append(text, side);
    if (pinnedRoomIds.includes(room.roomId)) { const pin = element("span", "room-pin"); pin.append(icon("push-pin-fill")); side.append(pin); }
    row.addEventListener("click", () => openRoomFromList(room.roomId));
    roomList.append(row);
  }
  if (rooms.length === 0) roomList.append(element("p", "empty-list", "No chats yet. Start a chat or make a group."));
  roomList.scrollTop = scrolled;
}

let settingsListTimer: ReturnType<typeof setTimeout> | null = null;
/** Settings keeps its half-filled forms, so only the room list beside it is updated. */
function updateBesideSettings(): void {
  settingsListTimer ??= setTimeout(() => {
    settingsListTimer = null;
    const list = root?.querySelector<HTMLElement>(".room-list");
    if (list && activeSection === "settings") fillRoomList(list);
  }, 300);
}

/** For names and pictures that arrive later. Settings is redrawn too, unless someone is typing there. */
function renderDetails(): void {
  if (activeSection === "settings" && !document.activeElement?.matches("input, select, textarea")) renderApp();
  else renderFromSync();
}

function renderFromSync(): void {
  if (activeSection === "settings") { updateBesideSettings(); return; }
  if (sdkRenderQueued) return;
  scheduleAlertNames();
  // Don't steal focus from the search box mid-word.
  if (inSearchBox(document.activeElement) || touchingMessage()) { sdkRenderPending = true; return; }
  sdkRenderQueued = true;
  // During a call the chat behind it updates once a second, which keeps the video smooth.
  const next = openCalls().length ? (run: () => void) => setTimeout(run, 1000) : requestAnimationFrame;
  next(() => {
    sdkRenderQueued = false;
    if (activeSection === "settings") return;
    if (touchingMessage()) { sdkRenderPending = true; return; }
    sdkRenderPending = false;
    renderApp();
  });
}
let alertNamesTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleAlertNames(): void {
  if (alertNamesTimer || !nativePushAvailable()) return;
  alertNamesTimer = setTimeout(() => {
    alertNamesTimer = null;
    const userId = currentSession?.userId;
    if (!client || !userId) return;
    const rooms = client.getRooms().filter((room) => room.getMyMembership() === "join").map((room) => ({ id: room.roomId, name: roomTitle(room, userId) }));
    // People too, so a call alert can say who is calling.
    const people = new Map<string, string>();
    for (const { id } of rooms) {
      const room = client.getRoom(id);
      if (room && room.getJoinedMemberCount() <= maxGroupCallSize) for (const member of room.getJoinedMembers()) if (member.userId !== userId && people.size < 300) people.set(member.userId, senderName(room, member.userId));
    }
    void saveAlertNames(userId, currentSession!.baseUrl, [...rooms, ...[...people].map(([id, name]) => ({ id, name }))]).catch(() => {});
  }, 3000);
}
let displayNameDraft: string | null = null;
let ownDisplayName: string | null = null;
let statusText = "";
const draftTextByRoom = new Map<string, string>();
const replyToByRoom = new Map<string, string>();
const editingByRoom = new Map<string, string>();
const searchByRoom = new Map<string, string>();
let lastTypingSent = 0;
const typingShareKey = storageKey("share-typing-v1");
const quickReactions = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
// Synapse's defaults; an `events` override replaces the whole map, so restate them.
const defaultRoomEventLevels = { "m.room.name": 50, "m.room.power_levels": 100, "m.room.history_visibility": 100, "m.room.canonical_alias": 50, "m.room.avatar": 50, "m.room.tombstone": 100, "m.room.server_acl": 100, "m.room.encryption": 100 };

/** Text with http(s) links made clickable; everything else stays plain text. */
function linkedText(text: string): DocumentFragment {
  const fragment = document.createDocumentFragment();
  for (const part of linkParts(text)) {
    if (typeof part === "string") { fragment.append(part); continue; }
    const link = element("a", "message-link", part.href);
    link.href = part.href;
    // Isolates the address from right-to-left tricks in the text around it.
    link.dir = "ltr";
    link.target = "_blank";
    link.rel = "noopener noreferrer nofollow";
    fragment.append(link);
  }
  return fragment;
}

/** True for an encrypted event this device could decrypt. Anything else may come from the server. */
function blocked(userId: string | undefined | null): boolean {
  return Boolean(userId && client?.isUserIgnored(userId));
}

function memberIdLine(userId: string, label: string): HTMLElement {
  const line = element("small", "member-id", label);
  line.title = "This ID never changes, so you can tell apart people with the same name";
  void memberId(userId).then((id) => line.append(element("code", "", id)));
  return line;
}

/** The library answers from its own copy, which can be older than a change made on another device. */
async function newestAccountData<T>(target: MatrixClient, type: string): Promise<T | null> {
  try { return await target.http.authedRequest<T>(Method.Get, `/user/${encodeURIComponent(target.getUserId()!)}/account_data/${type}`); }
  catch (error) { if ((error as { errcode?: string }).errcode === "M_NOT_FOUND") return null; throw error; }
}

async function setBlocked(userId: string, on: boolean): Promise<void> {
  const target = client;
  if (!target) return;
  if (on && !await confirmAction(`Block ${userId}?`, "Their messages, calls and invitations are hidden from you, and they are not told. In a shared group, others still see what they write, and they can still read what you write there.", "Block")) return;
  try {
    const saved = await newestAccountData<{ ignored_users?: object }>(target, "m.ignored_user_list");
    const list = new Set(Object.keys(saved?.ignored_users ?? {}));
    if (on) list.add(userId); else list.delete(userId);
    await target.setIgnoredUsers([...list]);
    void alertPreferencesChanged(target);
    if (client === target) { setStatus(on ? `${userId} is blocked` : `${userId} is unblocked. Messages sent while blocked may not appear.`); renderApp(); }
  } catch (error) { setStatus(`Could not change the block: ${errorMessage(error)}`); }
}

/** The other person in a two-person chat. */
function onlyOther(room: Room): string | undefined {
  const others = room.getMembers().filter((member) => ["join", "invite"].includes(member.membership ?? "") && member.userId !== currentSession?.userId);
  return others.length === 1 ? others[0].userId : undefined;
}

function invitedBy(room: Room): string | undefined {
  return room.currentState.getStateEvents("m.room.member", currentSession?.userId ?? "")?.getSender();
}

function readable(event: MatrixEvent): boolean {
  return !blocked(event.getSender()) && event.isEncrypted() && !event.isDecryptionFailure() && !event.isRedacted();
}

/** Grows the message box with its text, up to about six lines. */
function fitComposer(input: HTMLTextAreaElement): void {
  input.style.height = "auto";
  if (input.value) input.style.height = `${Math.min(input.scrollHeight, 140)}px`;
  else input.style.removeProperty("height");
}

/** People whose @name is in the text. */
function mentionedIn(body: string, people: { userId: string; name: string }[]): string[] {
  return people.filter((person) => new RegExp(`(^|\\s)@${person.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u").test(body)).map((person) => person.userId);
}

function focusComposer(value?: string): void {
  const input = root?.querySelector<HTMLTextAreaElement>(".composer textarea");
  if (!input) return;
  if (value !== undefined) input.value = value;
  fitComposer(input);
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}

async function toggleReaction(room: Room, eventId: string, key: string, mine: MatrixEvent | undefined): Promise<void> {
  const target = client;
  if (!target) return;
  try {
    if (mine?.getId()) await target.redactEvent(room.roomId, mine.getId()!);
    else {
      await requireKnownIdentities(target, room);
      await target.sendEvent(room.roomId, reactionType as never, { event_id: eventId, key } as never);
    }
  } catch (error) { setStatus(`Reaction failed: ${errorMessage(error)}`); }
}
let roomSearch = "";
let searchingOlder = false;
let foundTimer: ReturnType<typeof setTimeout> | undefined;
let activeVoiceRecorder: MediaRecorder | null = null;
let activeVoiceStream: MediaStream | null = null;
let recoveryState: "checking" | "setup" | "restore" | "ready" = "checking";
let temporaryRecoveryKey: { id: string; key: Uint8Array<ArrayBuffer> } | null = null;
// Decrypted attachments are held as object URLs. Insertion order is eviction
// order, so the oldest entries are released once the budget is exceeded.
const mediaUrls = new Map<string, { url: string; bytes: number; blob: Blob }>();
const mediaNodes = new Map<string, HTMLMediaElement>();
const mediaCacheBudget = 192 * 1024 * 1024;
const mediaCacheEntries = 24;
let mediaCacheBytes = 0;
const loadingPictures = new Set<string>();
const pictureTries = new Map<string, number>();
// Pictures are never evicted, so a screen full of them can't download in a loop.
const pictureUrls = new Map<string, string>();
const maxPictures = 300;
const maxPictureBytes = 5 * 1024 * 1024;
const openingOnce = new Set<string>();
// Kept after a photo leaves the cache, so its place in the chat keeps its size.
const photoSizes = new Map<string, [width: number, height: number]>();
const triedPhotos = new Set<string>();
const maxAutomaticPhotoBytes = 10 * 1024 * 1024;
// Event ids whose object URL an open dialog still needs.
const pinnedMedia = new Set<string>();
let viewedOnceIds: string[] = [];
let openRoomMenu: string | null = null;
let lastSweepAt = Date.now();
let verificationDialogRequest: VerificationRequest | null = null;
// Room id -> user ids in that room that have at least one unverified device.
const unverifiedMembers = new Map<string, string[]>();
// Room id -> user ids whose security identity changed and was not accepted yet.
const changedMembers = new Map<string, string[]>();
const lastReadEvents = new Map<string, string>();
const loadingHistory = new Set<string>();
const presenceCache = new Map<string, { presence: string; lastSeen?: number }>();
const redactionsInFlight = new Set<string>();
const disappearingChoices = [0, 60_000, 3_600_000, 86_400_000, 604_800_000] as const;
let lastScreenshotSignal = 0;

function accountRoomKey(kind: string, roomId: string): string {
  return `${storageKey(`${kind}-v1`)}:${currentSession?.userId || "signed-out"}:${roomId}`;
}
function roomClearTime(roomId: string): number {
  const stored = Number(localStorage.getItem(accountRoomKey("clear", roomId)));
  return Number.isFinite(stored) && stored > 0 ? stored : 0;
}
function disappearingDuration(roomId: string): number {
  const stored = Number(localStorage.getItem(accountRoomKey("expiry", roomId)));
  return disappearingChoices.find((value) => value === stored) ?? 0;
}
const expiryChoices = [[0, "Off"], [60_000, "1m"], [3_600_000, "1h"], [86_400_000, "1d"], [604_800_000, "7d"]] as const;
function setExpiry(roomId: string, value: string, label: string): void {
  localStorage.setItem(accountRoomKey("expiry", roomId), value);
  setStatus(value === "0" ? "New messages will stay" : `New messages from you disappear after ${label.replace(/^After /, "")}`);
}

function messageExpiry(event: MatrixEvent): number | null {
  const ttl = flag(event.getOriginalContent(), "expires_in_ms");
  // A message that first went through nearby phones counts from when it was written.
  const nearbyAt = flag(event.getOriginalContent(), "nearby_at");
  return typeof ttl === "number" && disappearingChoices.includes(ttl as never) && ttl > 0 ? Math.min(event.getTs(), typeof nearbyAt === "number" ? nearbyAt : Infinity) + ttl : null;
}
function loadViewedOnce(userId: string): void {
  viewedOnceIds = [];
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(viewedOnceKey(userId)) || "[]");
    if (Array.isArray(parsed)) viewedOnceIds = parsed.filter((id): id is string => typeof id === "string").slice(0, viewedOnceLimit);
  } catch { /* An unreadable list means nothing has been opened on this device. */ }
}
function viewedOnce(eventId: string): boolean {
  return viewedOnceIds.includes(eventId);
}
function markViewedOnce(eventId: string): void {
  const owner = currentSession?.userId;
  if (!owner || viewedOnceIds.includes(eventId)) return;
  // One capped list per account instead of one storage key per attachment.
  viewedOnceIds = [eventId, ...viewedOnceIds].slice(0, viewedOnceLimit);
  localStorage.setItem(viewedOnceKey(owner), JSON.stringify(viewedOnceIds));
}
/** Deletes a message together with its edits, which carry the full text too. */
async function redactMessage(target: MatrixClient, roomId: string, eventId: string): Promise<void> {
  const sender = target.getRoom(roomId)?.findEventById(eventId)?.getSender() ?? currentSession?.userId;
  const edits: string[] = [];
  let from: string | undefined;
  do {
    const page = await target.fetchRelations(roomId, eventId, "m.replace", null, { limit: 100, from });
    for (const edit of page.chunk) if (edit.sender === sender && !edit.unsigned?.redacted_because) edits.push(edit.event_id);
    from = page.next_batch;
  } while (from && edits.length < 1000);
  for (const editId of edits) await target.redactEvent(roomId, editId);
  await target.redactEvent(roomId, eventId);
}
let redactingExpired = false;
const goneErrors = ["M_FORBIDDEN", "M_NOT_FOUND"];
/** Deletes this account's expired messages, including ones no longer loaded. */
async function redactExpired(target: MatrixClient, ownId: string): Promise<void> {
  if (redactingExpired) return;
  redactingExpired = true;
  try {
    for (const item of duePending(ownId).slice(0, 20)) {
      if (client !== target) return;
      try { await redactMessage(target, item.roomId, item.eventId); }
      catch (error) {
        // Offline or rate limited: the next sweep tries again.
        if (!goneErrors.includes((error as { errcode?: string }).errcode || "")) return;
      }
      dropPending(ownId, item.eventId);
    }
  } finally { redactingExpired = false; }
}
function sweepExpiredMessages(): void {
  const target = client;
  const ownId = currentSession?.userId;
  if (!target || !ownId) return;
  const now = Date.now();
  let changed = sweepNearby(now);
  for (const room of target.getRooms()) {
    if (room.getMyMembership() !== "join") continue;
    for (const event of room.getLiveTimeline().getEvents()) {
      const eventId = event.getId();
      const expires = messageExpiry(event);
      if (!expires) continue;
      // A message that expired since the last sweep has to disappear from view.
      if (room.roomId === activeRoomId && expires > lastSweepAt && expires <= now) changed = true;
      if (eventId?.startsWith("$") && !event.isRedacted() && event.getSender() === ownId && event.getRelation()?.rel_type !== "m.replace") addPending(ownId, { roomId: room.roomId, eventId, at: expires });
    }
  }
  lastSweepAt = now;
  void redactExpired(target, ownId);
  // Re-rendering rebuilds the timeline, so only do it when something changed.
  if (changed && activeRoomId) renderApp();
}
setInterval(sweepExpiredMessages, 30000);

function handleViewOnceReceipt(event: MatrixEvent): void {
  const target = client;
  const roomId = event.getRoomId();
  const eventId = flag(event.getOriginalContent(), "view_once_receipt");
  if (!target || !roomId || !readable(event) || typeof eventId !== "string" || !eventId.startsWith("$") || event.getSender() === currentSession?.userId) return;
  const original = target.getRoom(roomId)?.getLiveTimeline().getEvents().find((item) => item.getId() === eventId);
  if (!original || original.isRedacted() || original.getSender() !== currentSession?.userId || !readable(original) || flag(original.getOriginalContent(), "view_once") !== true || redactionsInFlight.has(eventId)) return;
  // Only someone who could decrypt the attachment knows its key.
  if (flag(event.getOriginalContent(), "view_once_proof") !== mediaProof(original.getOriginalContent().file as EncryptedMedia)) return;
  redactionsInFlight.add(eventId);
  void target.redactEvent(roomId, eventId).catch(() => {}).finally(() => redactionsInFlight.delete(eventId));
}

async function logCapture(kind: CaptureKind): Promise<void> {
  const target = client;
  const sender = currentSession?.userId;
  const roomId = activeSection === "chats" ? activeRoomId : null;
  const room = roomId ? target?.getRoom(roomId) : null;
  if (!roomId || !sender || !target || !room?.hasEncryptionStateEvent()) return;
  const now = Date.now();
  if (now - lastScreenshotSignal < 2000) return;
  lastScreenshotSignal = now;
  try {
    await requireKnownIdentities(target, room);
    await target.sendMessage(roomId, {
      msgtype: sdk.MsgType.Notice,
      body: `${sender} ${captureText(kind)}`,
      [customKey("screenshot")]: true,
      [customKey("capture_kind")]: kind,
    } as RoomMessageEventContent);
    setStatus("The room was told about this screen capture");
  } catch (error) { setStatus(`Could not log the screen capture: ${errorMessage(error)}`); }
}
/** iPhones only report when recording starts or stops, so ask whether it is already running. */
function askCaptureState(): void {
  (window as { webkit?: { messageHandlers?: { captureState?: { postMessage(value: string): void } } } }).webkit?.messageHandlers?.captureState?.postMessage("");
}
// Windows sends only keyup for PrintScreen.
for (const name of ["keydown", "keyup"] as const) {
  window.addEventListener(name, (event) => { if (isCaptureShortcut(event)) void logCapture("shortcut"); });
}
window.addEventListener("beforeprint", () => void logCapture("print"));
// Sent by the native apps. Both spellings: an old APK still uses the pre-rename name.
for (const name of ["anomychat-screenshot", "sales-messenger-screenshot"]) {
  window.addEventListener(name, (event) => void logCapture(captureKind((event as CustomEvent).detail)));
}

function presenceLabel(userId: string): string {
  const state = presenceCache.get(userId);
  if (state?.presence === "online") return "Online";
  if (!state?.lastSeen) return "Offline";
  const minutes = Math.max(1, Math.floor((Date.now() - state.lastSeen) / 60000));
  if (minutes < 60) return `Last online ${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Last online ${hours}h ago`;
  return `Last online ${Math.floor(hours / 24)}d ago`;
}

async function refreshRoomPresence(roomId: string): Promise<void> {
  const target = client;
  const room = target?.getRoom(roomId);
  if (!target || !room) return;
  await Promise.all(room.getJoinedMembers().map(async (member) => {
    try {
      const state = await target.getPresence(member.userId);
      if (client !== target) return;
      presenceCache.set(member.userId, {
        presence: state.presence,
        lastSeen: state.last_active_ago === undefined ? undefined : Date.now() - state.last_active_ago,
      });
    } catch { /* Presence may be disabled or hidden by the server. */ }
  }));
  if (client === target && activeRoomId === roomId) renderApp();
}

function applyTheme(): void {
  const dark = themePreference === "dark" || (themePreference === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  // The clock and battery stay readable on the app's own background.
  if (Capacitor.isNativePlatform()) void SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
  applyAccent();
}
function colorLuminance(rgb: number[]): number {
  return rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }).reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
}
function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
function applyAccent(): void {
  const rgb = [1, 3, 5].map((offset) => parseInt(brandAccent.slice(offset, offset + 2), 16));
  const luminance = colorLuminance(rgb);
  const darkInk = colorLuminance([23, 21, 20]);
  const dark = document.documentElement.dataset.theme === "dark";
  document.documentElement.style.setProperty("--accent", brandAccent);
  document.documentElement.style.setProperty("--on-accent", contrast(luminance, darkInk) >= contrast(luminance, 1) ? "#171514" : "#fff");
  const strong = [...rgb];
  const surfaceLuminance = dark ? colorLuminance([23, 23, 25]) : 1;
  const target = dark ? 255 : 0;
  // Bounded: rounding can stall one step short of the target, and a hung loop
  // here would freeze the page.
  for (let step = 0; step < 64 && contrast(colorLuminance(strong), surfaceLuminance) < 4.5; step++) {
    for (let i = 0; i < 3; i++) strong[i] = Math.round(strong[i] * 0.9 + target * 0.1);
  }
  const strongHex = `#${strong.map((value) => value.toString(16).padStart(2, "0")).join("")}`;
  const strongLuminance = colorLuminance(strong);
  document.documentElement.style.setProperty("--accent-strong", strongHex);
  document.documentElement.style.setProperty("--on-accent-strong", contrast(strongLuminance, darkInk) >= contrast(strongLuminance, 1) ? "#171514" : "#fff");
}
applyTheme();
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

async function loadBranding(): Promise<void> {
  try {
    const response = await fetch("/branding.json", { cache: "no-store" });
    if (!response.ok) return;
    const config = await response.json();
    if (typeof config.name !== "string" || typeof config.accent !== "string" || !/^#[0-9a-fA-F]{6}$/.test(config.accent)) return;
    brandName = config.name.slice(0, 40);
    brandIcon = typeof config.icon === "string" && /^\/(?:icons\/default\.svg|icons\/icon-192\.png|branding-icon\.png(?:\?v=\d+)?)$/.test(config.icon) ? config.icon : brandIcon;
    document.title = brandName;
    brandAccent = config.accent;
    applyAccent();
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    favicon?.setAttribute("href", brandIcon);
    favicon?.setAttribute("type", brandIcon.endsWith(".svg") ? "image/svg+xml" : "image/png");
    document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')?.setAttribute("href", brandIcon.endsWith(".svg") ? "/icons/icon-192.png" : brandIcon);
    document.querySelectorAll<HTMLElement>("[data-brand-name]").forEach((node) => { node.textContent = brandName; });
    document.querySelectorAll<HTMLImageElement>("[data-brand-icon]").forEach((node) => { node.src = brandIcon; });
  } catch { /* Keep the bundled default when the config is unavailable. */ }
}
void loadBranding();
window.addEventListener("focus", () => void loadBranding());
document.addEventListener("visibilitychange", () => { if (!document.hidden) void loadBranding(); });
function releaseMedia(eventId: string): void {
  const picture = pictureUrls.get(eventId);
  if (picture) { URL.revokeObjectURL(picture); pictureUrls.delete(eventId); }
  const entry = mediaUrls.get(eventId);
  if (!entry) return;
  URL.revokeObjectURL(entry.url);
  mediaCacheBytes -= entry.bytes;
  mediaUrls.delete(eventId);
  mediaNodes.delete(eventId);
}

/** True while an attachment is playing, loading, or open in a dialog. */
function mediaInUse(eventId: string): boolean {
  if (pinnedMedia.has(eventId)) return true;
  const node = mediaNodes.get(eventId);
  if (node?.isConnected && !node.paused) return true;
  const url = mediaUrls.get(eventId)?.url;
  return Boolean(url && [...document.images].some((image) => image.src === url && !image.complete));
}

function cacheMediaUrl(eventId: string, url: string, blob: Blob): void {
  const bytes = blob.size;
  releaseMedia(eventId);
  mediaUrls.set(eventId, { url, bytes, blob });
  mediaCacheBytes += bytes;
  // Evict oldest first, never the entry just added, so a decrypted 100 MB file
  // cannot be kept alive for the rest of the session.
  for (const oldest of [...mediaUrls.keys()]) {
    if (mediaCacheBytes <= mediaCacheBudget && mediaUrls.size <= mediaCacheEntries) break;
    // Revoking a URL that is still in use would break playback or an open
    // attachment, so the budget gives way to what the page is showing.
    if (oldest !== eventId && !mediaInUse(oldest)) releaseMedia(oldest);
  }
}

function mediaUrlFor(eventId: string): string | undefined {
  return mediaUrls.get(eventId)?.url ?? pictureUrls.get(eventId);
}

function clearMediaUrls(): void {
  pinnedMedia.clear();
  for (const eventId of [...mediaUrls.keys(), ...pictureUrls.keys()]) releaseMedia(eventId);
  mediaUrls.clear();
  mediaNodes.clear();
  mediaCacheBytes = 0;
  loadingPictures.clear();
  photoSizes.clear();
  triedPhotos.clear();
  pictureTries.clear();
}

/**
 * Re-renders replace the whole tree, and a freshly created audio element loses
 * playback position, so the element for a voice message is reused.
 */
function playerElement(eventId: string, url: string, label: string, video = false): HTMLMediaElement {
  const existing = mediaNodes.get(eventId);
  if (existing && existing.src === url) return existing;
  const audio = video ? element("video", "media-video") : element("audio", "voice-playback");
  if (audio instanceof HTMLVideoElement) audio.playsInline = true;
  audio.controls = true;
  audio.preload = "none";
  audio.src = url;
  audio.ariaLabel = label;
  mediaNodes.set(eventId, audio);
  return audio;
}

type PictureKind = "room" | "profile";
function pictureIn(event: MatrixEvent): { kind: PictureKind; owner: string } | null {
  if (event.isRedacted() || !event.isEncrypted() || event.isDecryptionFailure() || event.getType() !== "m.room.message") return null;
  const content = event.getOriginalContent();
  const marker = flag(content, "picture") as { kind?: string; owner?: string } | undefined;
  const sender = event.getSender();
  if (!sender || content.msgtype !== "m.image" || !content.file?.url || !["image/png", "image/jpeg", "image/webp"].includes(content.info?.mimetype)) return null;
  if (marker?.kind === "room") return { kind: "room", owner: sender };
  return marker?.kind === "profile" && marker.owner === sender ? { kind: "profile", owner: sender } : null;
}

function pictureSlot(event: MatrixEvent): string | null {
  const picture = pictureIn(event);
  return picture && (picture.kind === "room" ? event.getRoomId()! : picture.owner);
}

/** The newest picture, also when its message is too old to be loaded with the chat. */
function pictureEvent(room: Room, kind: PictureKind, owner?: string): MatrixEvent | undefined {
  const allowed = (event: MatrixEvent) => {
    const picture = pictureIn(event);
    return picture?.kind === kind && (kind === "room" ? (room.getMember(picture.owner)?.powerLevel ?? 0) >= 50 : picture.owner === owner);
  };
  const loaded = [...room.getLiveTimeline().getEvents()].reverse().find(allowed);
  const slot = kind === "room" ? room.roomId : owner!;
  if (loaded && client) keepPicture(client, slot, loaded);
  const kept = keptPicture(slot);
  return kept && allowed(kept) ? kept : loaded;
}

function roomAvatar(room: Room, owner?: string): HTMLElement {
  const event = pictureEvent(room, "room") || (owner ? pictureEvent(room, "profile", owner) : undefined);
  return pictureAvatar(event, (owner || roomTitle(room, currentSession?.userId)).replace(/^@/, "").slice(0, 1).toUpperCase() || "#", `${roomTitle(room, currentSession?.userId)} picture`);
}

function pictureAvatar(event: MatrixEvent | undefined, fallback: string, alt: string): HTMLElement {
  const eventId = event?.getId();
  const url = eventId && mediaUrlFor(eventId);
  if (url) {
    const image = element("img", "room-avatar picture-avatar");
    image.src = url;
    image.alt = alt;
    return image;
  }
  if (eventId && !loadingPictures.has(eventId) && pictureUrls.size < maxPictures) {
    loadingPictures.add(eventId);
    const content = event!.getOriginalContent();
    void loadMediaUrl(eventId, content.file as EncryptedMedia, content.info?.mimetype, true)
      .then(() => { pictureTries.delete(eventId); renderDetails(); })
      .catch(() => {
        const tries = (pictureTries.get(eventId) ?? 0) + 1;
        pictureTries.set(eventId, tries);
        if (tries < 6) setTimeout(() => { loadingPictures.delete(eventId); renderDetails(); }, tries * 10_000);
      });
  }
  return element("span", "room-avatar", fallback);
}

function ownAvatar(userId: string): HTMLElement {
  const event = client?.getRooms().flatMap((room) => pictureEvent(room, "profile", userId) ?? []).sort((a, b) => b.getTs() - a.getTs())[0];
  return pictureAvatar(event, userId.replace(/^@/, "").slice(0, 1).toUpperCase(), "Your profile picture");
}

/** Names and pictures from messages that are no longer loaded. */
async function loadDetails(target: MatrixClient): Promise<void> {
  const own = await readAccountData(target, profilePictureAccountData).catch(() => null) as { refs?: unknown } | null;
  if (client !== target) return;
  const older = (Array.isArray(own?.refs) ? own.refs : []).flatMap((ref): Ref[] => ref && typeof ref.roomId === "string" && typeof ref.eventId === "string" ? [[ref.roomId, ref.eventId]] : []);
  await loadKept(target, pictureSlot, older, () => { if (client === target) renderDetails(); });
  if (client !== target) return;
  await shareOwnDetails(target, renderDetails);
  // Names that came with the backup or from another device need no asking.
  setTimeout(() => { if (client === target) void tidyGroups(target); }, 20_000);
}

function applyPreference(type: string, content: unknown): void {
  const data = content && typeof content === "object" ? content as Record<string, unknown> : {};
  const name = localName(type);
  if (name === localName(pinnedRoomsAccountData)) {
    pinnedRoomIds = Array.isArray(data.rooms) ? data.rooms.filter((id): id is string => typeof id === "string").slice(0, 20) : [];
  } else if (name === localName(starredMessagesAccountData)) {
    starredMessages = Array.isArray(data.messages) ? data.messages.filter((ref): ref is StarredMessage =>
      ref && typeof ref.roomId === "string" && typeof ref.eventId === "string").slice(0, 200) : [];
  } else if (name === localName(roomWallpapersAccountData)) {
    roomWallpapers = {};
    if (data.rooms && typeof data.rooms === "object") {
      for (const [roomId, value] of Object.entries(data.rooms)) {
        if (wallpaperChoices.includes(value as WallpaperChoice) || typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)) roomWallpapers[roomId] = value as RoomWallpaper;
      }
    }
  }
  renderApp();
}

async function readAccountData(target: MatrixClient, type: string): Promise<unknown> {
  for (const candidate of bothKeys(localName(type) || type)) {
    const content = await target.getAccountDataFromServer(candidate as never);
    if (content) return content;
  }
  return null;
}

async function loadPreferences(target: MatrixClient): Promise<void> {
  for (const type of [pinnedRoomsAccountData, starredMessagesAccountData, roomWallpapersAccountData]) {
    try {
      const content = await readAccountData(target, type);
      if (client !== target) return;
      applyPreference(type, content);
    } catch { /* Keep the defaults when preferences are unavailable. */ }
  }
}

async function savePreference(type: string, content: Record<string, unknown>): Promise<boolean> {
  const target = client;
  if (!target) return false;
  try {
    await target.setAccountData(type as never, content as never);
    if (client !== target) return false;
    applyPreference(type, content);
    return true;
  } catch (error) {
    if (client === target) setStatus(`Could not save preference: ${errorMessage(error)}`);
    return false;
  }
}

async function togglePinnedRoom(roomId: string): Promise<void> {
  const next = pinnedRoomIds.includes(roomId) ? pinnedRoomIds.filter((id) => id !== roomId) : [roomId, ...pinnedRoomIds].slice(0, 20);
  if (await savePreference(pinnedRoomsAccountData, { rooms: next })) setStatus(next.includes(roomId) ? "Room pinned" : "Room unpinned");
}

async function toggleStarredMessage(roomId: string, eventId: string): Promise<void> {
  const exists = starredMessages.some((ref) => ref.roomId === roomId && ref.eventId === eventId);
  const next = exists ? starredMessages.filter((ref) => ref.roomId !== roomId || ref.eventId !== eventId)
    : [{ roomId, eventId }, ...starredMessages].slice(0, 200);
  if (await savePreference(starredMessagesAccountData, { messages: next })) setStatus(exists ? "Star removed" : "Message starred");
}

function picturePicker(label: string, onPick: (file: File) => Promise<void>): HTMLElement {
  const wrapper = element("div", "picture-picker");
  const input = element("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/webp";
  input.className = "file-input";
  input.ariaLabel = label;
  const button = element("button", "recovery-button", label);
  button.type = "button";
  button.addEventListener("click", () => input.click());
  input.addEventListener("change", async () => {
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    button.disabled = true;
    try { await onPick(file); }
    finally { button.disabled = false; }
  });
  wrapper.append(input, button);
  return wrapper;
}

function markRoomRead(roomId: string): void {
  const target = client;
  const room = target?.getRoom(roomId);
  const event = room?.getLiveTimeline().getEvents().filter((item) => item.isEncrypted() || item.getType() === "m.room.message").at(-1);
  const eventId = event?.getId();
  if (!target || !event || !eventId || lastReadEvents.get(roomId) === eventId) return;
  lastReadEvents.set(roomId, eventId);
  void target.sendReadReceipt(event).catch(() => { lastReadEvents.delete(roomId); });
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  content = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = content;
  return node;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
/** On the sign-in page the message stays there. In the app it pops up for a moment. */
function setStatus(message: string): void {
  statusText = message;
  const line = document.querySelector<HTMLElement>(".login-card #status");
  if (line) { line.textContent = message; return; }
  const toast = document.querySelector<HTMLElement>("#status") ?? element("div", "toast");
  if (!toast.isConnected) {
    toast.id = "status";
    toast.role = "status";
    toast.popover = "manual";
    document.body.append(toast);
  }
  clearTimeout(toastTimer);
  toast.textContent = message;
  // shortcut: before Chrome 114 there are no popovers, so the message can be behind an open window. Remove when those phones are no longer supported.
  const popovers = typeof toast.showPopover === "function";
  const hide = () => { if (!popovers) toast.hidden = true; else if (toast.matches(":popover-open")) toast.hidePopover(); };
  // Closing first puts it above a window that opened meanwhile.
  hide();
  if (!message) return;
  if (popovers) toast.showPopover(); else toast.hidden = false;
  toastTimer = setTimeout(hide, message.endsWith("…") ? 20_000 : Math.min(9000, 2500 + message.length * 45));
}

function errorMessage(error: unknown): string {
  // The library adds its own name, the status code and the web address.
  return (error instanceof Error ? error.message : String(error)).replace(/^\w*Error: (\[\d+\] )?/, "").replace(/ \(https?:[^)]*\)$/, "");
}

function loginErrorMessage(error: unknown): string {
  if (error && typeof error === "object" && "httpStatus" in error && error.httpStatus === 429) {
    const retry = "getRetryAfterMs" in error && typeof error.getRetryAfterMs === "function"
      ? error.getRetryAfterMs()
      : null;
    const wait = typeof retry === "number" && retry > 0 ? `in ${Math.ceil(retry / 1000)} seconds` : "after a short wait";
    return `Too many sign-in attempts. Try again ${wait}.`;
  }
  return errorMessage(error);
}

function saveSession(session: SavedSession): void {
  localStorage.setItem(sessionKey, JSON.stringify(session));
}

function loadSession(): SavedSession | null {
  try {
    const value = localStorage.getItem(sessionKey);
    if (!value) return null;
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object") return null;
    const candidate = parsed as Partial<SavedSession>;
    if (
      typeof candidate.baseUrl !== "string" ||
      typeof candidate.userId !== "string" ||
      typeof candidate.accessToken !== "string" ||
      typeof candidate.deviceId !== "string" ||
      (candidate.cryptoStorePrefix !== undefined && (typeof candidate.cryptoStorePrefix !== "string" || !candidate.cryptoStorePrefix))
    ) return null;
    return candidate as SavedSession;
  } catch {
    return null;
  }
}

function renderLogin(): void {
  document.querySelector("#status")?.remove();
  root!.replaceChildren();
  const page = element("main", "login-page");
  const card = element("section", "login-card");
  const loginLogo = element("img", "login-logo") as HTMLImageElement;
  loginLogo.src = brandIcon;
  loginLogo.alt = "";
  loginLogo.dataset.brandIcon = "";
  card.append(
    loginLogo,
    element("p", "eyebrow", "PRIVATE TEAM COMMUNICATION"),
    element("h1", "", brandName),
    element("p", "muted", "Sign in to your secure workspace."),
  );
  card.querySelector("h1")!.setAttribute("data-brand-name", "");
  const form = element("form", "login-form");
  const serverLabel = element("label", "", "Matrix server URL");
  const serverInput = element("input");
  serverInput.name = "homeserver";
  serverInput.type = "url";
  serverInput.required = true;
  serverInput.value = configuredBaseUrl;
  serverInput.placeholder = "https://chat.example.com";
  serverLabel.append(serverInput);
  const userLabel = element("label", "", "Matrix username");
  const userInput = element("input");
  userInput.name = "username";
  userInput.autocomplete = "username";
  userInput.required = true;
  userInput.placeholder = "alice";
  userLabel.append(userInput);
  const passLabel = element("label", "", "Password");
  const passInput = element("input");
  passInput.name = "password";
  passInput.type = "password";
  passInput.autocomplete = "current-password";
  passInput.required = true;
  passLabel.append(passInput);
  const button = element("button", "primary", "Sign in");
  button.type = "submit";
  form.append(serverLabel, userLabel, passLabel, button);
  const forgot = element("button", "text-button", "Forgot password? Request help");
  forgot.type = "button";
  forgot.addEventListener("click", async () => {
    if (!userInput.value.trim()) { setStatus("Enter your username first."); userInput.focus(); return; }
    forgot.disabled = true;
    try {
      const server = new URL(serverInput.value.trim());
      const local = ["localhost", "127.0.0.1"].includes(server.hostname);
      if (server.protocol !== "https:" && !(server.protocol === "http:" && local && !Capacitor.isNativePlatform())) throw new Error("Use an HTTPS Matrix server.");
      const helpBase = local && server.port === "8008" && location.port === "5173" ? location.origin : server.origin;
      const response = await fetch(new URL("/_account/password-requests", helpBase), {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: userInput.value.trim().toLowerCase() }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Request could not be sent.");
      setStatus(data.message || "If this is your account, contact an administrator through a trusted channel.");
    } catch (error) { setStatus(`Could not request help: ${errorMessage(error)}`); }
    finally { forgot.disabled = false; }
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    button.disabled = true;
    setStatus("Signing in…");
    try {
      const server = new URL(serverInput.value.trim());
      const local = ["localhost", "127.0.0.1"].includes(server.hostname);
      if (server.protocol !== "https:" && !(server.protocol === "http:" && local && !Capacitor.isNativePlatform())) {
        throw new Error("Use an HTTPS Matrix server. Local HTTP is only allowed in a desktop browser.");
      }
      const baseUrl = server.origin + server.pathname.replace(/\/$/, "");
      const loginClient = sdk.createClient({ baseUrl });
      const typedName = userInput.value.trim();
      const response = await loginClient.loginRequest({
        type: "m.login.password",
        // "@alice" without a server is not a full address.
        identifier: { type: "m.id.user", user: typedName.includes(":") ? typedName : typedName.replace(/^@/, "") },
        password: passInput.value,
        initial_device_display_name: deviceName(),
      });
      if (!response.access_token || !response.device_id || !response.user_id) {
        throw new Error("The server did not return a complete device session.");
      }
      const session = {
        baseUrl,
        userId: response.user_id,
        accessToken: response.access_token,
        deviceId: response.device_id,
        cryptoStorePrefix: `sales-messenger:${encodeURIComponent(response.user_id)}:${encodeURIComponent(response.device_id)}`,
      };
      const password = passInput.value;
      passInput.value = "";
      skipMetaMigration(session.userId);
      await claimTab(showOtherTab, true);
      try { await connect(session); }
      catch (error) {
        // Don't leave an orphaned device on the server.
        loginClient.setAccessToken(session.accessToken);
        await loginClient.logout(true).catch(() => {});
        throw error;
      }
      saveSession(session);
      offerRecoveryAfterLogin = true;
      await ensureCrossSigning(client!, session.userId, { password });
    } catch (error) {
      setStatus(`Sign-in failed: ${loginErrorMessage(error)}`);
      button.disabled = false;
    }
  });
  card.append(form, forgot, element("p", "status", statusText));
  card.lastElementChild!.id = "status";
  page.append(card);
  root!.append(page);
}

// Signing out or moving to another tab ends an opening that is still under way.
let opening = 0;
async function connect(session: SavedSession): Promise<void> {
  const mine = opening;
  stopRingtone();
  pushFeedbackText = "";
  loadViewedOnce(session.userId);
  loadPrivateMeta(session.userId);
  notificationsSeenAt = Number(localStorage.getItem(notificationsSeenKey(session.userId))) || Date.now();
  localStorage.setItem(notificationsSeenKey(session.userId), String(notificationsSeenAt));
  if (Capacitor.isNativePlatform() && new URL(session.baseUrl).protocol !== "https:") {
    throw new Error("This mobile app requires an HTTPS Matrix server. Sign in again with its HTTPS address.");
  }
  client?.stopClient();
  clearMediaUrls();
  forgetKept();
  forgetOwnDetails();
  pinnedRoomIds = [];
  starredMessages = [];
  roomWallpapers = {};
  if (pendingProfileUrl) URL.revokeObjectURL(pendingProfileUrl);
  pendingProfileUrl = null;
  pendingProfilePicture = null;
  displayNameDraft = null;
  ownDisplayName = null;
  lastReadEvents.clear();
  loadingHistory.clear();
  presenceCache.clear();
  const prefix = session.cryptoStorePrefix ?? "matrix-js-sdk";
  const store = savedChats(prefix, (roomId, eventId) => {
    const event = client?.getRoom(roomId)?.findEventById(eventId);
    if (viewedOnce(eventId)) return true;
    if (!event) return false;
    const expiry = messageExpiry(event);
    return event.isRedacted() || event.getTs() <= roomClearTime(roomId) || Boolean(expiry && expiry <= Date.now());
  });
  const next = sdk.createClient({
    store,
    // A lost connection fails at once, so Retry or nearby phones can take over without waiting for hidden retries.
    scheduler: new sdk.MatrixScheduler(sdk.MatrixScheduler.RETRY_BACKOFF_RATELIMIT),
    baseUrl: session.baseUrl,
    accessToken: session.accessToken,
    userId: session.userId,
    deviceId: session.deviceId,
    fetchFn: syncFetch,
    cryptoCallbacks: {
      cacheSecretStorageKey: (id, _info, key) => { temporaryRecoveryKey = { id, key }; },
      getSecretStorageKey: async ({ keys }) => {
        const cached = temporaryRecoveryKey;
        return cached && cached.id in keys ? [cached.id, cached.key] : null;
      },
    },
  });
  // The library keeps repeating a microphone error until it forgets the failed request.
  const media = next.getMediaHandler();
  const askForMedia = media.getUserMediaStream.bind(media);
  media.getUserMediaStream = (...wanted) => askForMedia(...wanted).catch((error) => {
    (media as unknown as { getMediaStreamPromise?: unknown }).getMediaStreamPromise = undefined;
    throw error;
  });
  // Private windows may refuse storage; the app then works online only.
  await store.startup().catch(() => {});
  // Keep each device's keys across refreshes without opening another device's store.
  await startWithoutWaiting();
  await next.initRustCrypto({ cryptoDatabasePrefix: prefix });
  // Encrypt only to devices their owner has signed (MSC4153).
  next.getCrypto()?.setDeviceIsolationMode(new OnlySignedDevicesIsolationMode());
  if (mine !== opening) { next.stopClient(); await store.destroy(); throw new Error("Sign-in was cancelled."); }
  client = next;
  currentSession = session;
  startNearby(next, session.userId, renderFromSync, setStatus, (userId, roomId) => { const room = next.getRoom(roomId); return blocked(userId) || !room || roomPushMuted(room); });
  // Asks the browser not to clear this data when space runs low.
  void navigator.storage?.persist?.().catch(() => {});
  void next.getProfileInfo(session.userId).then((profile) => {
    if (client === next) { ownDisplayName = privatePersonName(session.userId) || profile.displayname || null; renderApp(); }
  }).catch(() => { /* The username remains available when profile lookup fails. */ });
  recoveryState = "checking";
  temporaryRecoveryKey = null;
  let readyForAlerts = false;
  let interrupted = false;
  let lastSyncAt = 0;
  let savedEvents: Set<string> | null = null;
  next.on(ClientEvent.Sync, (state, _previous, data) => {
    if (data?.fromCache) {
      savedEvents = new Set(next.getRooms().flatMap((room) => room.getLiveTimeline().getEvents().slice(-20).map((event) => event.getId() || "")));
      setTimeout(() => { if (client === next && !readyForAlerts) setStatus("No connection. Showing saved chats."); }, 8000);
      renderFromSync();
      return;
    }
    if (state === "ERROR" && !interrupted) { interrupted = true; if (readyForAlerts) setStatus("Connection lost. Reconnecting…"); }
    if (state === "SYNCING" && interrupted) { interrupted = false; if (statusText.startsWith("Connection lost") || statusText.startsWith("No connection")) setStatus("Connected again"); }
    // Retried on each sync until the alert's room has loaded.
    if (state === "PREPARED" || state === "SYNCING") {
      lastSyncAt = Date.now();
      nearbyOnline(next);
      if (pendingAlertRoom) openAlertRoom(pendingAlertRoom, pendingAlertAnswer);
      if (pendingAlertAlias) void openAlertAlias(pendingAlertAlias, pendingAlertAnswer);
    }
    if (state === "PREPARED") { if (!readyForAlerts) { void loadDetails(next); void refreshRecoveryState(next); if (savedEvents) void dropDeletedRooms(next, store); showWaitingCalls(next, savedEvents); void checkMembershipLinks(next); void alertPreferencesChanged(next); void checkNewSignIns(next); setTimeout(() => leaveOldGroupCalls(next), 4000); } readyForAlerts = true; void migratePlaintextMeta(next).then(renderFromSync); scheduleTrustRefresh(1500); void updateCallLevels(next); renderApp(); sweepExpiredMessages(); void loadPreferences(next); }
  });
  next.on(RoomEvent.Timeline, (event, room, toStartOfTimeline) => {
    if (toStartOfTimeline && room && loadingHistory.has(room.roomId)) return;
    if (readyForAlerts && !toStartOfTimeline && room && event.getType() === "m.room.member" && event.getContent().membership === "join" && event.getPrevContent().membership !== "join") {
      welcomeNewMember(next, room, event.getStateKey() || "");
    }
    if (readyForAlerts && !toStartOfTimeline && event.isEncrypted() && event.getSender() !== session.userId && room?.getMyMembership() === "join" && !roomPushMuted(room) && document.hidden && !webPushEnabled(session.userId) && localStorage.getItem(notificationsKey) === "on" && "Notification" in window && Notification.permission === "granted") {
      new Notification(brandName, { body: "New message", tag: room.roomId });
    }
    if (room?.roomId === activeRoomId && !document.hidden && !toStartOfTimeline) markRoomRead(room.roomId);
    renderFromSync();
  });
  next.on(MatrixEventEvent.Decrypted, (event) => {
    const metaRoom = next.getRoom(event.getRoomId());
    if (absorbPrivateMeta(event, metaRoom)) renderFromSync();
    answerNameRequest(next, event, metaRoom, blocked);
    absorbNearby(event);
    // Kept even when only a group is shared with them, for a private chat later.
    const picture = pictureIn(event);
    if (picture?.kind === "profile") keepPicture(next, picture.owner, event);
    saveKeptSoon(next);
    shareSoon(next, renderDetails);
    handleViewOnceReceipt(event);
    sweepExpiredMessages(); renderFromSync();
  });
  next.on(ClientEvent.AccountData, (event) => {
    const name = localName(event.getType());
    if (!name) return;
    if (event.getType() === ownDetailsType && readyForAlerts) void shareOwnDetails(next, renderDetails);
    if ([pinnedRoomsAccountData, starredMessagesAccountData, roomWallpapersAccountData].some((type) => localName(type) === name)) applyPreference(event.getType(), event.getContent());
  });
  next.on(RoomEvent.Receipt, renderFromSync);
  next.on(RoomMemberEvent.Typing, renderFromSync);
  next.on(RoomEvent.LocalEchoUpdated, renderFromSync);
  next.on(RoomEvent.Name, renderFromSync);
  next.on(RoomEvent.MyMembership, (room, membership) => {
    renderFromSync();
    if (membership === "invite" && client === next) void joinApproved(next, room);
    // An invitation that waited while this device was offline is an old call.
    if (membership === "invite" && client === next && Date.now() - lastSyncAt < 40_000 && isCallRoom(room)) showCallInvite(room);
    if (membership !== "invite" && membership !== "join" && groupRing?.roomId === room.roomId) closeGroupRing();
  });
  next.on(RoomEvent.Redaction, (redaction) => {
    // Release only the redacted message's attachment.
    const redacted = redaction.event.redacts ?? (redaction.getContent() as { redacts?: unknown }).redacts;
    if (typeof redacted === "string") { pinnedMedia.delete(redacted); releaseMedia(redacted); loadingPictures.delete(redacted); dropPicture(redacted); shareSoon(next, renderDetails); }
    renderFromSync();
  });
  // Token revoked (password change, admin reset): back to sign-in.
  next.on(HttpApiEvent.SessionLoggedOut, () => {
    if (client !== next) return;
    void signOut({ revoked: true });
  });
  next.on(UserEvent.Presence, (_event, user) => {
    presenceCache.set(user.userId, { presence: user.presence, lastSeen: user.currentlyActive ? Date.now() : user.getLastActiveTs() || undefined });
    renderFromSync();
  });
  next.on(ClientEvent.DeleteRoom, renderFromSync);
  next.on(CryptoEvent.VerificationRequestReceived, (request) => {
    if (client !== next || !request.pending) return;
    verificationDialog(request, "Device verification requested");
  });
  for (const event of [CryptoEvent.DevicesUpdated, CryptoEvent.UserTrustStatusChanged, CryptoEvent.KeysChanged] as const) {
    next.on(event, () => { if (client === next) scheduleTrustRefresh(); });
  }
  next.on(CryptoEvent.DevicesUpdated, (users) => { if (readyForAlerts && users.includes(session.userId)) void checkNewSignIns(next); });
  next.on(GroupCallEventHandlerEvent.Ended, renderFromSync);
  const liveCalls = new Set<string>();
  next.on(GroupCallEventHandlerEvent.Incoming, (call) => {
    const roomId = call.room.roomId;
    const changed = () => {
      if (client !== next) return;
      if (groupRing?.roomId === roomId) groupRing.refresh();
      if (!call.participants.size) liveCalls.delete(roomId);
      else if (!liveCalls.has(roomId)) {
        liveCalls.add(roomId);
        if (!inGroupCall()) groupCallStarted(call.room);
      }
      renderFromSync();
    };
    call.on(GroupCallEvent.ParticipantsChanged, changed);
    changed();
  });
  next.on(CallEventHandlerEvent.Incoming, (call) => {
    // The group call answers its own connections.
    if (client !== next || call.groupCallId) return;
    // Left ringing, so the caller cannot tell they are blocked.
    if (blocked(call.getOpponentMember()?.userId)) return;
    if (!canTakeAnotherCall() || groupRing || !next.getRoom(call.roomId)?.hasEncryptionStateEvent()) {
      call.reject();
      if (!ringingCall) stopNativeRinging();
      void ringRoom(next, call.roomId, { state: "answered" });
      return;
    }
    showCall(call, true);
    const declined = declinedAlert;
    if (declined && (callStarts.get(call.callId) ?? 0) <= declined.at) void roomForAlias(session.userId, [call.roomId], declined.alias).then((roomId) => { if (roomId && ringingCall?.call === call) ringingCall.decline(); });
    if (document.hidden && !webPushEnabled(session.userId) && localStorage.getItem(notificationsKey) === "on" && "Notification" in window && Notification.permission === "granted") {
      new Notification(brandName, { body: "Incoming call — open the app to answer", tag: call.roomId });
    }
  });
  guardCallEvents(next);
  await next.startClient({ initialSyncLimit: 30 });
  renderApp();
  void refreshWebPush(next, session.userId, brandName).catch((error) => setStatus(`Background alerts need attention: ${errorMessage(error)}`));
  void startNativePush(next, session.userId, brandName).catch((error) => setStatus(`Android alerts need attention: ${errorMessage(error)}`));
  void nameThisDevice(next, session.deviceId).catch(() => {});
  void offerUpdate();
  void offerFullScreenCalls();
}

let askingFullScreen = false;
/** Without this Android permission a locked phone rings but does not show who is calling. "Cancel" is kept for a week, or until the next version. */
async function offerFullScreenCalls(): Promise<void> {
  const cancelled = storageKey("full-screen-cancelled-v1");
  const target = client;
  const [version, at] = (localStorage.getItem(cancelled) ?? "").split("|");
  if (askingFullScreen || !target || !nativePushAvailable() || version === appVersion && Date.now() - Number(at) < 7 * 86_400_000) return;
  askingFullScreen = true;
  try {
    if (!await fullScreenCallsBlocked().catch(() => false)) return;
    while (document.querySelector("dialog[open]")) await new Promise((resolve) => setTimeout(resolve, 2000));
    if (client !== target) return;
    if (await confirmAction("Show calls on the lock screen?", "Your phone is not showing AnomyChat calls while it is locked. Turn on the switch for AnomyChat on the next screen. If it is already on, turn it off and on again.", "Continue")) await openFullScreenSettings();
    else localStorage.setItem(cancelled, `${appVersion}|${Date.now()}`);
  } finally { askingFullScreen = false; }
}

let updateCheckedAt = 0;
/** Tells Android users about a new version, at most every six hours unless they ask. */
async function offerUpdate(asked = false): Promise<void> {
  const target = client;
  if (!target || !updatesAvailable() || (!asked && Date.now() - updateCheckedAt < 6 * 60 * 60 * 1000)) return;
  updateCheckedAt = Date.now();
  try {
    const { current, version } = await checkForUpdate(target.getHomeserverUrl());
    if (client !== target) return;
    if (version && (asked || shouldAsk(version)) && !openCalls().length) showUpdate(target.getHomeserverUrl(), current, version);
    else if (asked && !version) setStatus(`You have the latest version (${current}).`);
  } catch (error) { if (asked) setStatus(errorMessage(error)); }
}

function showUpdate(server: string, current: string, version: string): void {
  if (document.querySelector(".update-dialog")) return;
  const dialog = recoveryDialog("Update available", false);
  dialog.classList.add("update-dialog");
  const progress = element("p", "muted", "Your chats and sign-in stay on this phone.");
  const update = element("button", "primary", "Update");
  const later = element("button", "text-button", "Later");
  update.type = later.type = "button";
  update.addEventListener("click", async () => {
    update.disabled = true;
    try {
      await installUpdate(server, (percent) => { progress.textContent = `Downloading… ${percent}%`; });
      progress.textContent = "Tap Install when Android asks.";
    } catch (error) { progress.textContent = errorMessage(error); }
    finally { update.disabled = false; }
  });
  later.addEventListener("click", () => { askLater(version); dialog.close(); });
  dialog.append(element("p", "", `Version ${version} is ready. You have ${current}.`), progress, update, later);
}

/** Updates rooms this account manages, so members can no longer end each other's calls. */
async function updateCallLevels(target: MatrixClient): Promise<void> {
  for (const room of target.getRooms()) {
    if (client !== target) return;
    if (room.getMyMembership() === "join" && callLevelsOutdated(room)) await allowCallsInRoom(target, room).catch(() => {});
  }
}

/** Whether a call has already ended or been answered, so opening the app never rings for it again. */
async function callIsOver(target: MatrixClient, invite: MatrixEvent, fresh: boolean): Promise<boolean> {
  const roomId = invite.getRoomId()!;
  const timeline = target.getRoom(roomId)?.getLiveTimeline().getEvents() ?? [];
  let events = timeline.slice(timeline.indexOf(invite) + 1);
  if (fresh) {
    // Just after opening, the first sync can be an old copy that stops partway through a call.
    const recent = await target.createMessagesRequest(roomId, null, 30, Direction.Backward).catch(() => null);
    if (recent) events = recent.chunk.map(target.getEventMapper({ preventReEmit: true }));
  }
  const callId = invite.getContent().call_id;
  for (const event of events) {
    await target.decryptEventIfNeeded(event).catch(() => {});
    if (!event.isEncrypted() || event.getContent().call_id !== callId) continue;
    const type = event.getType();
    if (type === "m.call.hangup" || type === "m.call.reject" || (type === "m.call.answer" && event.getSender() === target.getUserId())) return true;
  }
  return false;
}

/** Drops call events the server could have written itself, and 1:1 calls in group rooms. */
function guardCallEvents(target: MatrixClient): void {
  const handler = target.callEventHandler as unknown as { handleCallEvent(event: MatrixEvent): Promise<void> } | undefined;
  if (!handler) return;
  const handle = handler.handleCallEvent.bind(handler);
  const startedAt = Date.now();
  handler.handleCallEvent = async (event) => {
    if (!event.isEncrypted() || event.isDecryptionFailure()) return;
    const roomId = event.getRoomId();
    if (!roomId) {
      // Group call setup must come from someone in that room.
      const group = target.groupCallEventHandler?.getGroupCallById(event.getContent().conf_id);
      if (group?.room.getMember(event.getSender() || "")?.membership !== "join") return;
    }
    if (roomId && event.getType() === "m.call.invite" && (target.getRoom(roomId)?.getJoinedMemberCount() !== 2 || await callIsOver(target, event, Date.now() - startedAt < 30000))) return;
    if (roomId && event.getType() === "m.call.invite") callStarts.set(event.getContent().call_id, Date.now() - event.getLocalAge());
    await handle(event);
  };
}

/** After a crash this device can still be listed in a call, which would stop new calls there from ringing. */
function leaveOldGroupCalls(target: MatrixClient): void {
  if (client !== target || inGroupCall()) return;
  for (const room of target.getRooms()) {
    const call = target.getGroupCallForRoom(room.roomId);
    if (call && groupCallPeople(target, room.roomId).includes(target.getUserId()!)) void call.cleanMemberState().catch(() => {});
  }
}

/** The library ignores calls that were already ringing when the app started, so hand them over here. After opening from saved chats it only misses the saved ones. */
function showWaitingCalls(target: MatrixClient, saved: Set<string> | null): void {
  const handler = target.callEventHandler as unknown as { evaluateEventBuffer(events: MatrixEvent[]): Promise<void>; eventBufferPromiseChain?: Promise<void> } | undefined;
  if (!handler) return;
  const recent = target.getRooms().filter((room) => room.getMyMembership() === "join" && room.getJoinedMemberCount() === 2)
    .flatMap((room) => room.getLiveTimeline().getEvents().filter((event) => event.isEncrypted() && event.getLocalAge() < 60_000 && (!saved || saved.has(event.getId() || ""))));
  if (!recent.length) return;
  // Later call events wait for these, so a hang-up is never handled before its call.
  handler.eventBufferPromiseChain = (handler.eventBufferPromiseChain ?? Promise.resolve()).then(() => handler.evaluateEventBuffer(recent)).catch(() => {});
}

async function refreshRecoveryState(target: MatrixClient): Promise<void> {
  try {
    const crypto = target.getCrypto();
    if (!crypto) throw new Error("Encryption is unavailable.");
    // Backup starts a moment after the app does; asking earlier wrongly offered to restore again.
    if (await crypto.getSessionBackupPrivateKey() && !await crypto.getActiveSessionBackupVersion()) await crypto.checkKeyBackupAndEnable();
    const [storageKey, backup, localBackupKey, activeBackupVersion] = await Promise.all([
      target.secretStorage.getKey(),
      crypto.getKeyBackupInfo(),
      crypto.getSessionBackupPrivateKey(),
      crypto.getActiveSessionBackupVersion(),
    ]);
    if (client !== target) return;
    recoveryState = storageKey && backup ? localBackupKey && activeBackupVersion === backup.version ? "ready" : "restore" : "setup";
    renderApp();
    if (offerRecoveryAfterLogin && !document.querySelector("dialog[open]")) {
      offerRecoveryAfterLogin = false;
      if (recoveryState === "restore") requestRecoveryKey(true);
      else if (recoveryState === "setup") recoverySetupOptions(true);
    }
  } catch (error) {
    if (client !== target) return;
    if (error instanceof ConnectionError) setTimeout(() => { if (client === target) void refreshRecoveryState(target); }, 30_000);
    else setStatus(`Recovery status unavailable: ${errorMessage(error)}`);
  }
}

function recoveryDialog(title: string, closeable = true, call = false): HTMLDialogElement {
  const dialog = element("dialog", "recovery-dialog");
  const heading = element("h2", "", title);
  if (closeable) {
    const header = element("div", "dialog-heading");
    const close = element("button", "dialog-close");
    close.append(icon("x"));
    close.type = "button";
    close.ariaLabel = `Close ${title}`;
    close.addEventListener("click", () => dialog.close());
    header.append(heading, close);
    dialog.append(header);
  } else dialog.append(heading);
  dialog.addEventListener("close", () => { if (!dialog.open) dialog.remove(); });
  document.body.append(dialog);
  // While only a call may show, another window must not block its buttons.
  if (call || !isCallOnly()) dialog.showModal(); else dialog.show();
  return dialog;
}

function confirmAction(title: string, description: string, action: string): Promise<boolean> {
  return new Promise((resolve) => {
    const dialog = recoveryDialog(title);
    dialog.append(element("p", "", description));
    const cancel = element("button", "text-button", "Cancel");
    const confirm = element("button", "danger-button", action);
    cancel.type = confirm.type = "button";
    cancel.addEventListener("click", () => dialog.close());
    confirm.addEventListener("click", () => { dialog.returnValue = "confirm"; dialog.close(); });
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "confirm"), { once: true });
    dialog.append(cancel, confirm);
  });
}

function matrixUserId(value: string, currentUserId: string): string {
  const input = value.trim().replace(/^@/, "");
  if (!input || /\s/.test(input)) throw new Error("Enter one valid Matrix username.");
  const server = currentUserId.slice(currentUserId.indexOf(":") + 1);
  return `@${input.includes(":") ? input : `${input.toLowerCase()}:${server}`}`;
}

function roomType(room: Room): string {
  return roomKind(room) ?? "room";
}

function isGroupRoom(room: Room): boolean {
  return isGroup(room, currentSession?.userId);
}

/** Marks older named rooms as groups, so a device that cannot read the name yet does not show them as a person. Then asks for names still missing here. */
async function tidyGroups(target: MatrixClient): Promise<void> {
  const ownId = target.getUserId();
  const crypto = target.getCrypto();
  if (!ownId || !crypto) return;
  // An unsigned device gets no room keys, so asking from it could never be answered.
  const signed = (await crypto.getDeviceVerificationStatus(ownId, target.getDeviceId() ?? "").catch(() => null))?.signedByOwner;
  for (const room of target.getRooms()) {
    if (client !== target) return;
    if (room.getMyMembership() !== "join" || !room.hasEncryptionStateEvent() || isCallRoom(room)) continue;
    if (!roomKind(room) && privateRoomName(room.roomId) && room.currentState.maySendStateEvent(roomKindType, ownId)) await target.sendStateEvent(room.roomId, roomKindType as never, { kind: "group" } as never, "").catch(() => {});
    else if (signed) await askForName(target, room).catch(() => {});
  }
}

/** A list of people to tick, with a box that filters it and takes a username nobody here has chatted with yet. */
function peoplePicker(session: SavedSession, skip: (userId: string) => boolean, onChange: () => void): { node: HTMLElement; picked: Set<string>; search: HTMLInputElement } {
  const picked = new Set<string>();
  const node = element("div", "people-picker");
  const search = element("input");
  search.type = "search";
  search.placeholder = "Search, or type a username";
  search.ariaLabel = "Search people or type a username";
  search.autocapitalize = "off";
  const list = element("div", "call-people");
  const feedback = element("p", "status");
  const add = (userId: string, name: string, checked: boolean) => {
    const row = element("label", "call-person");
    const box = element("input");
    box.type = "checkbox";
    box.checked = checked;
    if (checked) picked.add(userId);
    box.addEventListener("change", () => { if (box.checked) picked.add(userId); else picked.delete(userId); onChange(); });
    const text = element("span", "activity-text");
    text.append(element("strong", "", name), element("span", "", userId));
    row.append(box, text);
    row.dataset.userId = userId;
    row.dataset.search = `${name} ${userId}`.toLocaleLowerCase();
    if (checked) list.prepend(row); else list.append(row);
  };
  for (const person of callContacts()) if (!skip(person.userId)) add(person.userId, person.name, false);
  const rows = () => [...list.children] as HTMLElement[];
  search.addEventListener("input", () => { feedback.textContent = ""; for (const row of rows()) row.hidden = !row.dataset.search!.includes(search.value.trim().toLocaleLowerCase()); });
  // Enter adds the typed username instead of sending the whole form.
  search.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    if (!search.value.trim()) return;
    try {
      const userId = matrixUserId(search.value, session.userId);
      if (userId === session.userId) throw new Error("That is you. Enter someone else's username.");
      if (blocked(userId)) throw new Error("You blocked this person. Unblock them first.");
      if (skip(userId)) throw new Error("They are already in this group.");
      const row = rows().find((item) => item.dataset.userId === userId);
      if (row) { const box = row.querySelector("input")!; if (!box.checked) box.click(); }
      else { add(userId, userId, true); onChange(); }
      search.value = "";
      for (const item of rows()) item.hidden = false;
    } catch (error) { feedback.textContent = errorMessage(error); }
  });
  node.append(search, list, feedback);
  return { node, picked, search };
}

function newGroup(): void {
  const target = client;
  const session = currentSession;
  if (!target || !session) return;
  const dialog = recoveryDialog("New group");
  const form = element("form", "recovery-form");
  const nameLabel = element("label", "field-label", "Group name");
  const name = element("input");
  name.required = true;
  name.maxLength = 120;
  nameLabel.append(name);
  let picture: File | null = null;
  const pictureNote = element("small", "muted");
  const picker = picturePicker("Add a picture (optional)", async (file) => { picture = file; pictureNote.textContent = file.name; });
  picker.append(pictureNote);
  const count = element("p", "muted");
  const people = peoplePicker(session, () => false, () => { count.textContent = !people.picked.size ? "Pick people now, or add them later." : people.picked.size === 1 ? "1 person picked" : `${people.picked.size} people picked`; });
  count.textContent = "Pick people now, or add them later.";
  const feedback = element("p", "status");
  const submit = element("button", "primary", "Create group");
  submit.type = "submit";
  form.append(nameLabel, picker, count, people.node, feedback, submit);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const groupName = name.value.trim();
    if (!groupName) return;
    submit.disabled = true;
    feedback.textContent = "Creating the group…";
    try {
      const result = await createEncryptedRoom(target, [...people.picked], undefined, true);
      if (client !== target) return;
      keepRoomName(result.room_id, groupName);
      const named = await waitForEncryptedRoom(target, result.room_id).then((created) => sendRoomMeta(target, created, { name: groupName })).then(() => true, () => false);
      if (client !== target) return;
      const pictured = !picture || await sendSecurePicture([result.room_id], picture, "room");
      if (client !== target) return;
      dialog.close();
      shareSoon(target, renderDetails);
      openRoomFromList(result.room_id);
      setStatus(!named ? `Group created. ${recoveryState === "restore" ? "Others see its name once this device is unlocked with your recovery key." : "Its name could not be shared. Save it again in Group info."}${pictured ? "" : " Add the picture there too."}` : !pictured ? "Group created, but the picture was not saved. Add it in Group info." : people.picked.size ? "Group created. The people you picked get an invitation." : "Group created");
    } catch (error) {
      feedback.textContent = `Could not create the group: ${errorMessage(error)}`;
      submit.disabled = false;
    }
  });
  dialog.append(form);
  name.focus();
}

function createEncryptedRoom(target: MatrixClient, invite: string[], type?: string, group = false): Promise<{ room_id: string }> {
  return target.createRoom({
    visibility: "private" as sdk.Visibility,
    preset: "private_chat" as sdk.Preset,
    invite,
    ...(type ? { creation_content: { type } } : {}),
    // New message key daily or every 50 messages: a leaked key unlocks less.
    initial_state: [{ type: "m.room.encryption", state_key: "", content: { algorithm: "m.megolm.v1.aes-sha2", rotation_period_ms: 86_400_000, rotation_period_msgs: 50 } }, groupCallState(),
      // Says only "this is a group", which the member list already shows. The name stays in encrypted messages.
      ...(group ? [{ type: roomKindType, state_key: "", content: { kind: "group" } }] : [])],
    power_level_content_override: { events: { ...defaultRoomEventLevels, ...callEventLevels } },
  });
}

const askedKey = (userId: string) => `${storageKey("asked-to-join-v1")}:${userId}`;
function askedRooms(): string[] {
  try { const list: unknown = JSON.parse(localStorage.getItem(askedKey(currentSession?.userId ?? "")) || "[]"); return Array.isArray(list) ? list.filter((id) => typeof id === "string") : []; } catch { return []; }
}
function saveAsked(rooms: string[]): void { localStorage.setItem(askedKey(currentSession?.userId ?? ""), JSON.stringify(rooms.slice(-50))); }

// A link opened before signing in waits here.
const waitingLinkKey = storageKey("join-link");
function keepLinkFromAddress(): void {
  const link = readJoinLink(location.hash);
  if (!link) return;
  sessionStorage.setItem(waitingLinkKey, location.hash);
  history.replaceState(history.state, "", location.pathname + location.search);
}

let reloadedChats = false;
/** Loads every chat from the server again when the saved copy has lost one. Keys and sign-in stay. */
async function reloadLostChats(target: MatrixClient, store: ReturnType<typeof savedChats>, joined: Set<string>): Promise<void> {
  const lost = () => [...joined].filter((roomId) => target.getRoom(roomId)?.getMyMembership() !== "join");
  if (reloadedChats || !lost().length) return;
  // A chat joined a moment ago may still be on its way.
  do {
    await new Promise((resolve) => setTimeout(resolve, 2000));
    joined = new Set((await target.getJoinedRooms()).joined_rooms);
  } while (client === target && (openCalls().length || ringingCall || groupRing || joiningGroupCall() || inGroupCall()));
  const session = currentSession;
  if (reloadedChats || client !== target || !session || !lost().length) return;
  reloadedChats = true;
  target.stopClient();
  store.wantsSave = () => false;
  await store.deleteAllData().catch(() => {});
  if (client === target) await openSaved(session);
}

/** The server does not mention rooms that were deleted while this device was offline. */
async function dropDeletedRooms(target: MatrixClient, store: ReturnType<typeof savedChats>): Promise<void> {
  const before = target.getRooms().filter((room) => room.getMyMembership() === "join");
  try {
    const joined = new Set((await target.getJoinedRooms()).joined_rooms);
    for (const room of before) {
      if (joined.has(room.roomId)) continue;
      dropSavedRoom(store, room.roomId);
      if (activeRoomId === room.roomId && client === target) activeRoomId = null;
    }
    await store.save(true);
    if (client === target) renderFromSync();
    await reloadLostChats(target, store, joined);
  } catch { /* Checked again at the next start. */ }
}

/** Joins rooms whose admin has approved, and opens an invite link that was waiting. */
async function checkMembershipLinks(target: MatrixClient): Promise<void> {
  for (const room of target.getRooms()) if (room.getMyMembership() === "invite") void joinApproved(target, room);
  const link = readJoinLink(sessionStorage.getItem(waitingLinkKey) ?? "");
  sessionStorage.removeItem(waitingLinkKey);
  if (link) askToJoin(link);
}

async function joinApproved(target: MatrixClient, room: Room): Promise<void> {
  if (!askedRooms().includes(room.roomId) || blocked(invitedBy(room))) return;
  saveAsked(askedRooms().filter((id) => id !== room.roomId));
  try { await target.joinRoom(room.roomId); if (client === target) { setStatus("Your request was approved. The room is in your list."); renderApp(); } }
  catch { /* It stays in Alerts as an invitation. */ }
}

function askToJoin({ roomId, name }: JoinLink): void {
  const target = client;
  if (!target) return;
  const membership = target.getRoom(roomId)?.getMyMembership();
  if (membership === "join" || membership === "invite") { openRoomFromList(roomId); return; }
  const dialog = recoveryDialog("Ask to join");
  const feedback = element("p", "status");
  const ask = element("button", "primary", "Ask to join");
  ask.type = "button";
  ask.addEventListener("click", async () => {
    ask.disabled = true;
    try {
      if (membership !== "knock") await target.knockRoom(roomId);
      saveAsked([...askedRooms().filter((id) => id !== roomId), roomId]);
      feedback.textContent = "Request sent. You join as soon as a room admin approves it.";
      ask.hidden = true;
    } catch (error) {
      feedback.textContent = (error as { errcode?: string }).errcode === "M_FORBIDDEN" ? "This link no longer works. Ask for a new one." : `Could not ask: ${errorMessage(error)}`;
      ask.disabled = false;
    }
  });
  dialog.append(element("p", "", name ? `The link says this room is “${name}”.` : "This link is for a private room."), element("p", "muted", "A room admin sees your username and decides. Only ask if you trust whoever sent you the link."), ask, feedback);
}

/** The invite link part of the invite window, for people who manage the room. */
function inviteLinkPanel(target: MatrixClient, room: Room): HTMLElement | null {
  const session = currentSession;
  if (!session || !room.hasEncryptionStateEvent() || !room.currentState.maySendStateEvent("m.room.join_rules", session.userId) || !room.canInvite(session.userId)) return null;
  const panel = element("section", "invite-link");
  const show = (on: boolean) => {
    panel.replaceChildren(element("h3", "", "Invite link"), element("p", "muted", on ? "Anyone with an account here can open this link and ask to join. You approve each person in Alerts." : "Share one link instead of typing usernames. You still approve each person."));
    const feedback = element("p", "status");
    const change = element("button", on ? "text-button" : "primary", on ? "Turn off link" : "Create link");
    change.type = "button";
    change.addEventListener("click", async () => {
      change.disabled = true;
      try { await target.sendStateEvent(room.roomId, "m.room.join_rules" as never, { join_rule: on ? "invite" : "knock" } as never, ""); show(!on); }
      catch (error) { feedback.textContent = `Could not change the link: ${errorMessage(error)}`; change.disabled = false; }
    });
    if (on) {
      const field = element("input");
      field.readOnly = true;
      field.ariaLabel = "Invite link";
      field.value = joinLink(target.getHomeserverUrl(), room.roomId, roomTitle(room, session.userId));
      field.addEventListener("focus", () => field.select());
      const copy = element("button", "primary", typeof navigator.share === "function" ? "Share link" : "Copy link");
      copy.type = "button";
      copy.addEventListener("click", async () => {
        try {
          if (typeof navigator.share === "function") await navigator.share({ url: field.value });
          else { await navigator.clipboard.writeText(field.value); feedback.textContent = "Link copied"; }
        } catch (error) { if ((error as Error).name !== "AbortError") { field.focus(); feedback.textContent = "Copy the selected link."; } }
      });
      panel.append(field, copy);
    }
    panel.append(change, feedback);
  };
  show(room.getJoinRule() === "knock");
  return panel;
}

const unknownInvite = "Invitation sent. If they don't receive it, check the spelling of the username.";
/** The server hides strangers, and has no profile for people whose name is encrypted, so neither answer is an error. */
async function accountKnown(target: MatrixClient, userId: string): Promise<boolean> {
  if (target.getRooms().some((room) => room.getMember(userId)?.membership === "join")) return true;
  try { await target.getProfileInfo(userId); return true; }
  catch (error) {
    if (["M_FORBIDDEN", "M_NOT_FOUND"].includes((error as { errcode?: string }).errcode ?? "")) return false;
    throw error;
  }
}

function inviteForm(roomId: string): void {
  const target = client;
  const session = currentSession;
  const room = target?.getRoom(roomId);
  if (!target || !session || !room) return;
  const dialog = recoveryDialog("Add members");
  const form = element("form", "recovery-form");
  const feedback = element("p", "status");
  const submit = element("button", "primary", "Send invitations");
  let sending = false;
  submit.type = "submit";
  submit.disabled = true;
  const people = peoplePicker(session, (userId) => ["join", "invite"].includes(room.getMember(userId)?.membership ?? ""), () => { submit.disabled = sending || !people.picked.size; });
  form.append(people.node, feedback, submit);
  const link = inviteLinkPanel(target, room);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (sending) return;
    sending = submit.disabled = true;
    feedback.textContent = "Sending invitations…";
    const failed: string[] = [];
    let unknown = false;
    let sent = 0;
    for (const userId of [...people.picked]) {
      try {
        unknown ||= !await accountKnown(target, userId);
        await target.invite(roomId, userId);
        people.picked.delete(userId);
        people.node.querySelector(`[data-user-id="${CSS.escape(userId)}"]`)?.remove();
        sent++;
      } catch (error) { failed.push(`${userId}: ${errorMessage(error)}`); }
    }
    if (client !== target) return;
    sending = false;
    if (failed.length) { feedback.textContent = `Could not invite ${failed.join("; ")}`; submit.disabled = !people.picked.size; return; }
    dialog.close();
    setStatus(unknown ? unknownInvite : sent === 1 ? "Invitation sent" : "Invitations sent");
  });
  dialog.append(form, ...(link ? [link] : []));
  people.search.focus();
}

// --- Device verification ----------------------------------------------------
// Matrix end-to-end encryption only means something if devices are checked, so
// this device signs itself with cross-signing at sign-in and can verify other
// devices by comparing emoji (SAS).

/** Password re-auth for uploading cross-signing keys, including the 401 challenge. */
/** A plain name for device lists, such as "Chrome on Windows". */
function deviceName(): string {
  if (Capacitor.isNativePlatform()) return Capacitor.getPlatform() === "ios" ? "iPhone app" : "Android app";
  const agent = navigator.userAgent;
  const browser = /Edg\//.test(agent) ? "Edge" : /Firefox\//.test(agent) ? "Firefox" : /Chrome\//.test(agent) ? "Chrome" : /Safari\//.test(agent) ? "Safari" : "Browser";
  const system = /Android/.test(agent) ? "Android" : /iPhone|iPad/.test(agent) ? "iPhone" : /Windows/.test(agent) ? "Windows" : /Mac OS/.test(agent) ? "Mac" : /Linux/.test(agent) ? "Linux" : "";
  return system ? `${browser} on ${system}` : browser;
}

/** Names devices signed in before names were set. */
async function nameThisDevice(target: MatrixClient, deviceId: string): Promise<void> {
  if (!(await target.getDevice(deviceId)).display_name) await target.setDeviceDetails(deviceId, { display_name: deviceName() });
}

function passwordAuth(userId: string, password: string) {
  return async (makeRequest: (auth: sdk.AuthDict | null) => Promise<void>): Promise<void> => {
    try {
      await makeRequest(null);
    } catch (error) {
      const challenge = error as { httpStatus?: number; data?: { session?: string } };
      if (challenge.httpStatus !== 401) throw error;
      await makeRequest({
        type: "m.login.password",
        identifier: { type: "m.id.user", user: userId },
        password,
        ...(challenge.data?.session ? { session: challenge.data.session } : {}),
      } as sdk.AuthDict);
    }
  };
}

/**
 * Publishes and self-signs cross-signing keys so other devices can be verified.
 * Without a password (a restored session) this can only finish if the recovery
 * key has already unlocked secret storage.
 */
async function ensureCrossSigning(target: MatrixClient, userId: string, options: { password?: string; fromSecretStorage?: boolean } = {}): Promise<void> {
  const crypto = target.getCrypto();
  if (!crypto) return;
  try {
    if (await crypto.isCrossSigningReady()) return;
    // Bootstrapping with no way to reach the existing private keys would publish a
    // new identity and void every verification anyone has already done, so that
    // case asks for a verification or a recovery key instead.
    if (await crypto.userHasCrossSigningKeys(userId, true)) {
      const storedKeys = options.fromSecretStorage && await Promise.all(
        ["master", "self_signing", "user_signing"].map((name) => target.secretStorage.get(`m.cross_signing.${name}`)),
      );
      if (!storedKeys || storedKeys.some((key) => !key)) {
        setStatus("This device is locked until you enter your recovery key (Settings) or verify it from another of your devices.");
        return;
      }
    }
    await crypto.bootstrapCrossSigning(options.password === undefined ? {} : { authUploadDeviceSigningKeys: passwordAuth(userId, options.password) });
  } catch (error) {
    if (client === target) setStatus(`Device signing is not set up yet: ${errorMessage(error)}`);
  }
}

/** The member's display name in this room, falling back to the Matrix ID. */
function senderName(room: Room | null | undefined, userId: string | undefined): string {
  if (!userId) return "Unknown";
  const nameOf = (id: string) => privatePersonName(id) || room?.getMember(id)?.name || id;
  const name = nameOf(userId);
  // Two people with one name could be mistaken for each other.
  const shared = room?.getJoinedMembers().some((member) => member.userId !== userId && nameOf(member.userId).toLocaleLowerCase() === name.toLocaleLowerCase());
  return shared ? `${name} (${userId})` : name;
}

function trustLabel(verified: boolean, own: boolean): string {
  if (verified) return "Verified";
  return own ? "Unverified — verify it or sign it out" : "Unverified";
}

let trustRefreshTimer: ReturnType<typeof setTimeout> | null = null;
/** Re-checks device trust in every encrypted room after a key or verification change. */
function scheduleTrustRefresh(delay = 400): void {
  if (trustRefreshTimer) clearTimeout(trustRefreshTimer);
  trustRefreshTimer = setTimeout(() => {
    trustRefreshTimer = null;
    const target = client;
    if (!target) return;
    const rooms = target.getRooms().filter((room) => room.getMyMembership() === "join" && room.hasEncryptionStateEvent());
    rooms.sort((a, b) => (a.roomId === activeRoomId ? -1 : b.roomId === activeRoomId ? 1 : 0));
    void (async () => { for (const room of rooms.slice(0, 60)) { if (client !== target) return; await refreshRoomTrust(room.roomId); } })();
  }, delay);
}

/** Everyone who receives this room's message keys: members and people invited. */
function keyRecipients(room: Room) {
  return [...room.getJoinedMembers(), ...room.getMembersWithMembership("invite")];
}

/** Records which people in a room have unverified devices or a new identity. */
async function refreshRoomTrust(roomId: string): Promise<void> {
  const target = client;
  const crypto = target?.getCrypto();
  const room = target?.getRoom(roomId);
  const ownId = currentSession?.userId;
  if (!target || !crypto || !room || !ownId || !room.hasEncryptionStateEvent()) return;
  try {
    const people = keyRecipients(room).map((member) => member.userId);
    const devices = await crypto.getUserDeviceInfo(people, true);
    const changed = await changedIdentities(target, room);
    const unverified: string[] = [];
    for (const [userId, userDevices] of devices) {
      for (const deviceId of userDevices.keys()) {
        if (userId === ownId && deviceId === currentSession?.deviceId) continue;
        const status = await crypto.getDeviceVerificationStatus(userId, deviceId);
        // Devices their owner never confirmed cannot read new messages, so they are not a warning.
        if (status?.signedByOwner && !status.isVerified()) { unverified.push(userId); break; }
      }
    }
    if (client !== target) return;
    const before = `${unverifiedMembers.get(roomId)}|${changedMembers.get(roomId)}`;
    unverifiedMembers.set(roomId, unverified);
    changedMembers.set(roomId, changed);
    if (before !== `${unverified}|${changed}`) renderFromSync();
  } catch { /* Device lists can be unavailable while offline. */ }
}

function verificationDialog(request: VerificationRequest, title: string): void {
  if (verificationDialogRequest) { setStatus("Finish the open verification before starting another."); return; }
  verificationDialogRequest = request;
  const dialog = recoveryDialog(title);
  const feedback = element("p", "status", request.initiatedByMe ? "Waiting for the other device to accept…" : "The other device wants to verify.");
  const codes = element("div", "sas-codes");
  const actions = element("div", "sas-actions");
  const close = element("button", "text-button", "Close");
  close.type = "button";
  close.addEventListener("click", () => dialog.close());
  dialog.append(element("p", "muted", "Compare the emoji on both devices in person, or over a channel you already trust. Do not confirm codes read out by someone you cannot identify."), feedback, codes, actions);
  dialog.addEventListener("close", () => {
    if (verificationDialogRequest === request) verificationDialogRequest = null;
    if (request.pending) void request.cancel().catch(() => {});
  }, { once: true });

  const showSas = (sas: ShowSasCallbacks): void => {
    if (sas.sas.emoji) {
      codes.replaceChildren(...sas.sas.emoji.map(([emoji, name]) => {
        const item = element("div", "sas-code");
        item.append(element("span", "sas-glyph", emoji), element("small", "", name));
        return item;
      }));
    } else if (sas.sas.decimal) {
      codes.replaceChildren(element("strong", "sas-decimal", sas.sas.decimal.join(" · ")));
    }
    feedback.textContent = "Do these appear in the same order on the other device?";
    const match = element("button", "primary", "They match");
    const mismatch = element("button", "danger-button", "They do not match");
    match.type = mismatch.type = "button";
    match.addEventListener("click", () => {
      match.disabled = mismatch.disabled = true;
      feedback.textContent = "Confirming…";
      void sas.confirm().catch((error: unknown) => { feedback.textContent = `Could not confirm: ${errorMessage(error)}`; });
    });
    mismatch.addEventListener("click", () => {
      sas.mismatch();
      feedback.textContent = "Verification cancelled. Treat that device as untrusted.";
      codes.replaceChildren();
      actions.replaceChildren(close);
    });
    actions.replaceChildren(match, mismatch);
  };

  let tracked: Verifier | null = null;
  const track = (verifier: Verifier): void => {
    if (tracked === verifier) return;
    tracked = verifier;
    verifier.on(VerifierEvent.ShowSas, showSas);
    const pendingSas = verifier.getShowSasCallbacks();
    if (pendingSas) showSas(pendingSas);
    verifier.verify().then(() => {
      feedback.textContent = "Verified. Both devices now trust each other.";
      codes.replaceChildren();
      actions.replaceChildren(close);
      scheduleTrustRefresh(0);
      setTimeout(() => scheduleTrustRefresh(0), 3000);
    }).catch((error: unknown) => {
      feedback.textContent = `Verification failed: ${errorMessage(error)}`;
      codes.replaceChildren();
      actions.replaceChildren(close);
    });
  };

  let starting = false;
  const onChange = (): void => {
    if (request.verifier) track(request.verifier);
    else if (request.initiatedByMe && request.phase === VerificationPhase.Ready && !starting) {
      starting = true;
      void request.startVerification("m.sas.v1").then(track).catch((error: unknown) => {
        // The other side may have started first; its verifier then arrives by event.
        if (!request.verifier) feedback.textContent = `Could not start verification: ${errorMessage(error)}`;
      });
    }
    if (request.phase === VerificationPhase.Cancelled) {
      feedback.textContent = `Verification cancelled${request.cancellationCode ? ` (${request.cancellationCode})` : ""}.`;
      codes.replaceChildren();
      actions.replaceChildren(close);
    }
  };
  request.on(VerificationRequestEvent.Change, onChange);
  dialog.addEventListener("close", () => request.off(VerificationRequestEvent.Change, onChange), { once: true });

  if (!request.initiatedByMe && request.phase === VerificationPhase.Requested) {
    const accept = element("button", "primary", "Start verification");
    const decline = element("button", "text-button", "Decline");
    accept.type = decline.type = "button";
    accept.addEventListener("click", () => {
      accept.disabled = true;
      feedback.textContent = "Accepting…";
      void request.accept().catch((error: unknown) => { feedback.textContent = `Could not accept: ${errorMessage(error)}`; accept.disabled = false; });
    });
    decline.addEventListener("click", () => dialog.close());
    actions.replaceChildren(accept, decline);
  }
  onChange();
}

async function startDeviceVerification(userId: string, deviceId: string): Promise<void> {
  const crypto = client?.getCrypto();
  if (!crypto) return;
  try {
    verificationDialog(await crypto.requestDeviceVerification(userId, deviceId), `Verify ${userId} · ${deviceId}`);
  } catch (error) { setStatus(`Could not request verification: ${errorMessage(error)}`); }
}

async function showDevices(): Promise<void> {
  const target = client;
  const session = currentSession;
  if (!target || !session) return;
  const dialog = recoveryDialog("Your devices");
  const status = element("p", "status", "Loading devices…");
  dialog.append(status);
  try {
    const crypto = target.getCrypto();
    const [response, signingReady, keys] = await Promise.all([
      target.getDevices(),
      crypto?.isCrossSigningReady() ?? false,
      crypto?.getUserDeviceInfo([session.userId], true).then((all) => all.get(session.userId)),
    ]);
    const rows = await Promise.all(response.devices.map(async (device) => ({ device, trust: await crypto?.getDeviceVerificationStatus(session.userId, device.device_id) })));
    if (client !== target) { dialog.close(); return; }
    rows.sort((a, b) => Number(b.device.device_id === session.deviceId) - Number(a.device.device_id === session.deviceId) || Number(b.device.last_seen_ts ?? 0) - Number(a.device.last_seen_ts ?? 0));
    const others = rows.map((row) => row.device.device_id).filter((id) => id !== session.deviceId);
    status.textContent = others.length ? "Sign out any device you no longer use or do not recognize." : "This is your only signed-in device.";
    if (!signingReady) dialog.append(element("p", "setting-feedback", "This device is still locked. Enter your recovery key in Settings, or verify it from another of your devices."));
    const list = element("ul", "member-list");
    for (const { device, trust } of rows) {
      const own = device.device_id === session.deviceId;
      const item = element("li", "member-row");
      const label = element("span", "", `${device.display_name || "Unnamed device"} · ${device.device_id}${own ? " (this device)" : ""}`);
      const lastSeen = Number(device.last_seen_ts);
      if (lastSeen > 0) label.append(element("small", "", `Last active ${new Date(lastSeen).toLocaleString()}`));
      if (trust?.isVerified()) label.append(withIcon(element("small", "trust-verified", "Verified"), "seal-check"));
      else if (!keys?.has(device.device_id)) label.append(element("small", "muted", "No encryption keys: cannot read messages"));
      else label.append(withIcon(element("small", "trust-unverified", trust?.signedByOwner ? "Not verified by this device" : "Not verified: cannot read new messages"), "warning"));
      item.append(label);
      const actions = element("div", "device-actions");
      if (!own && signingReady && keys?.has(device.device_id) && !trust?.isVerified()) {
        const verify = element("button", "text-button", "Verify");
        verify.type = "button";
        verify.ariaLabel = `Verify device ${device.device_id}`;
        verify.addEventListener("click", () => { dialog.close(); void startDeviceVerification(session.userId, device.device_id); });
        actions.append(verify);
      }
      const remove = element("button", "text-button", "Sign out");
      remove.type = "button";
      remove.ariaLabel = `Sign out device ${device.device_id}`;
      remove.addEventListener("click", () => { dialog.close(); if (own) void confirmSignOut(); else signOutDevices([device.device_id], device.display_name || device.device_id); });
      actions.append(remove);
      item.append(actions);
      list.append(item);
    }
    dialog.append(list);
    if (others.length > 1) {
      const all = element("button", "danger-button", "Sign out all other devices");
      all.type = "button";
      all.addEventListener("click", () => { dialog.close(); signOutDevices(others, `${others.length} other devices`); });
      dialog.append(all);
    }
  } catch (error) { status.textContent = `Could not load devices: ${errorMessage(error)}`; }
}

function changePasswordForm(): HTMLFormElement {
  const passwordForm = element("form", "display-name-form");
  const passwordFields: HTMLInputElement[] = [];
  for (const [label, autocomplete] of [["Current password", "current-password"], ["New password", "new-password"], ["Confirm new password", "new-password"]] as const) {
    const fieldLabel = element("label", "field-label", label);
    const input = element("input") as HTMLInputElement;
    input.type = "password";
    input.autocomplete = autocomplete;
    input.required = true;
    if (passwordFields.length > 0) input.minLength = 12;
    fieldLabel.append(input);
    passwordForm.append(fieldLabel);
    passwordFields.push(input);
  }
  const savePassword = element("button", "primary", "Change password");
  savePassword.type = "submit";
  const passwordFeedback = element("p", "setting-feedback", "Changing the password does not replace your Matrix recovery key.");
  passwordForm.append(savePassword, passwordFeedback);
  passwordForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const [oldInput, newInput, confirmInput] = passwordFields;
    if (newInput.value !== confirmInput.value) { passwordFeedback.textContent = "New passwords do not match."; return; }
    if (newInput.value.length < 12 || newInput.value.length > 256) { passwordFeedback.textContent = "Use a password of 12–256 characters."; return; }
    savePassword.disabled = true;
    try {
      await changeMatrixPassword(currentSession!.baseUrl, currentSession!.accessToken, currentSession!.userId, oldInput.value, newInput.value);
      passwordFeedback.textContent = "Password changed. Other devices were signed out; use your Matrix recovery key to restore history there.";
    } catch (error) { passwordFeedback.textContent = `Could not change password: ${errorMessage(error)}`; }
    finally { for (const input of passwordFields) input.value = ""; savePassword.disabled = false; }
  });
  return passwordForm;
}

function changePasswordNow(): void {
  const dialog = recoveryDialog("Now change your password");
  dialog.append(element("p", "", "The device is signed out. Someone may know your password, so choose a new one now."), changePasswordForm());
}

let signInTimer: ReturnType<typeof setTimeout> | null = null;
// A stranger who signs in without this app makes no keys, so no event tells us.
const lookForSignIns = () => { if (client && !document.hidden) void checkNewSignIns(client); };
setInterval(lookForSignIns, 5 * 60_000);
document.addEventListener("visibilitychange", lookForSignIns);

/** Tells the owner once about every device that signed in since this one. */
async function checkNewSignIns(target: MatrixClient): Promise<void> {
  const session = currentSession;
  if (!session || client !== target) return;
  const key = storageKey(`known-devices:${session.userId}`);
  try {
    const { devices } = await target.getDevices();
    if (client !== target) return;
    const saved = localStorage.getItem(key);
    const save = (ids: string[]) => localStorage.setItem(key, JSON.stringify(ids));
    if (!saved) { save(devices.map((device) => device.device_id)); return; }
    const known = JSON.parse(saved) as string[];
    const added = devices.find((device) => device.device_id !== session.deviceId && !known.includes(device.device_id));
    if (!added) return;
    if (document.querySelector("dialog[open]") || openCalls().length || inGroupCall()) {
      if (signInTimer) clearTimeout(signInTimer);
      signInTimer = setTimeout(() => void checkNewSignIns(target), 10_000);
      return;
    }
    const answered = () => { save([...devices.map((device) => device.device_id).filter((id) => known.includes(id)), added.device_id]); dialog.close(); };
    const dialog = recoveryDialog("New device signed in");
    const name = added.display_name || "Unnamed device";
    dialog.append(element("p", "", `${name} signed in to your account${added.last_seen_ts ? ` (last active ${new Date(added.last_seen_ts).toLocaleString()})` : ""}. If you do not recognize it, sign it out.`));
    const yes = element("button", "primary", "It's mine");
    yes.type = "button";
    yes.addEventListener("click", () => { answered(); void checkNewSignIns(target); });
    const no = element("button", "danger-button", "Sign it out");
    no.type = "button";
    // Asked again next time unless the device is really gone.
    no.addEventListener("click", () => { dialog.close(); signOutDevices([added.device_id], name, () => { changePasswordNow(); void checkNewSignIns(target); }); });
    const actions = element("div", "device-actions");
    actions.append(no, yes);
    dialog.append(actions);
  } catch { /* Checked again at the next change or start. */ }
}

/** Signs out other devices after checking the password. */
function signOutDevices(deviceIds: string[], name: string, after = () => void showDevices()): void {
  const target = client;
  const userId = currentSession?.userId;
  if (!target || !userId) return;
  const dialog = recoveryDialog(`Sign out ${name}?`);
  dialog.append(element("p", "", "It loses access at once, stops getting alerts, and erases its messages and keys the next time it connects. Enter your password to confirm."));
  const form = element("form", "recovery-form");
  const password = element("input");
  password.type = "password";
  password.autocomplete = "current-password";
  password.placeholder = password.ariaLabel = "Account password";
  password.required = true;
  const submit = element("button", "danger-button", "Sign out");
  submit.type = "submit";
  const feedback = element("p", "status");
  form.append(password, submit, feedback);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    feedback.textContent = "Signing out…";
    const auth = passwordAuth(userId, password.value);
    password.value = "";
    try {
      await auth(async (dict) => { await target.deleteMultipleDevices(deviceIds, dict ?? undefined); });
      await Promise.all(deviceIds.map((id) => forgetDeviceAlerts(target, id)));
      if (client !== target) return;
      dialog.close();
      setStatus(deviceIds.length === 1 ? "Device signed out." : `${deviceIds.length} devices signed out.`);
      scheduleTrustRefresh();
      after();
    } catch (error) {
      feedback.textContent = (error as { errcode?: string }).errcode === "M_FORBIDDEN" ? "Wrong password. Nothing was changed." : `Could not sign out: ${errorMessage(error)}`;
      submit.disabled = false;
    }
  });
  dialog.append(form);
  password.focus();
}

/** Photos and files in the part of the chat that is loaded. Picking one jumps to its message. */
function showRoomMedia(room: Room): void {
  const dialog = recoveryDialog("Media and files");
  const list = element("div", "pick-list");
  for (const event of [...room.getLiveTimeline().getEvents()].reverse()) {
    const content = event.getOriginalContent();
    const eventId = event.getId();
    if (!eventId || event.getType() !== "m.room.message" || !readable(event) || !isChatMessage(room, event) || !content.file?.url || flag(content, "view_once") === true) continue;
    const choice = element("button");
    choice.type = "button";
    const kind = content.msgtype === "m.image" ? "Photo" : content.msgtype === "m.audio" ? "Voice message" : String(content.filename ?? content.body ?? "File");
    choice.append(element("strong", "", kind), element("small", "", `${personOrYou(room, event.getSender())} · ${dayName(event.getTs())}`));
    choice.addEventListener("click", () => { dialog.close(); openMessage(room.roomId, eventId); });
    list.append(choice);
  }
  dialog.append(list.childElementCount ? list : element("p", "", "No photos or files in the messages loaded here."));
  if (list.childElementCount) dialog.append(element("p", "muted", "Older ones appear after you load earlier messages in the chat."));
}

function roomDetails(roomId: string): void {
  const target = client;
  const session = currentSession;
  const room = target?.getRoom(roomId);
  if (!target || !session || !room) return;
  const group = isGroupRoom(room);
  const what = group ? "group" : "chat";
  const dialog = recoveryDialog(group ? "Group info" : "Chat info");
  dialog.classList.add("room-info");
  const again = () => { dialog.close(); roomDetails(roomId); };
  const feedback = element("p", "status");
  const top = element("div", "room-info-top");
  const heading = element("h3", "", roomTitle(room, session.userId));
  const topic = privateTopic(roomId);
  const created = room.currentState.getStateEvents("m.room.create", "");
  const people = `${room.getJoinedMemberCount()} ${room.getJoinedMemberCount() === 1 ? "member" : "members"}${room.getInvitedMemberCount() ? `, ${room.getInvitedMemberCount()} invited` : ""}`;
  const facts = element("div", "room-info-facts");
  facts.append(heading, ...(topic ? [element("p", "", topic)] : []), element("small", "muted", group ? people : onlyOther(room) ?? people));
  if (group && created) facts.append(element("small", "muted", `Created by ${personOrYou(room, created.getSender()).replace(/^You$/, "you")}, ${new Date(created.getTs()).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" })}`));
  top.append(roomAvatar(room, group ? undefined : onlyOther(room)), facts);
  dialog.append(top);
  if (nameMissing(room)) {
    const locked = recoveryState === "restore";
    const note = element("p", "muted", locked ? "This device cannot read the group's name yet." : "The group's name has not reached this device yet. It appears when an admin's app is next online.");
    dialog.append(note);
    if (locked) {
      const unlock = element("button", "recovery-button", "Enter recovery key");
      unlock.type = "button";
      unlock.addEventListener("click", () => { dialog.close(); requestRecoveryKey(); });
      dialog.append(unlock);
    }
  }
  const joined = room.getMyMembership() === "join";
  const mayName = joined && room.hasEncryptionStateEvent() && room.currentState.maySendStateEvent("m.room.name", session.userId);
  if (group && mayName) {
    const edit = element("details", "room-info-edit");
    edit.append(element("summary", "", "Edit name, description or picture"));
    const form = element("form", "recovery-form");
    const label = element("label", "field-label", "Group name");
    const input = element("input");
    input.value = privateRoomName(roomId) ?? "";
    input.required = true;
    input.maxLength = 120;
    label.append(input);
    const aboutLabel = element("label", "field-label", "Description (optional)");
    const about = element("input");
    about.value = topic ?? "";
    about.maxLength = 300;
    aboutLabel.append(about);
    const save = element("button", "primary", "Save");
    save.type = "submit";
    form.append(label, ...(room.currentState.maySendStateEvent("m.room.topic", session.userId) ? [aboutLabel] : []), save);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      save.disabled = true;
      const newName = input.value.trim();
      const newTopic = about.value.trim();
      try {
        await sendRoomMeta(target, room, { ...(newName !== privateRoomName(roomId) ? { name: newName } : {}), ...(newTopic !== (topic ?? "") ? { topic: newTopic } : {}) });
        if (room.currentState.getStateEvents("m.room.name", "")?.getContent()?.name) await target.setRoomName(roomId, "");
        // Rooms named before groups had a mark get it with their next change.
        if (!roomKind(room) && room.currentState.maySendStateEvent(roomKindType, session.userId)) await target.sendStateEvent(roomId, roomKindType as never, { kind: "group" } as never, "").catch(() => {});
        if (client === target) { setStatus("Group details saved"); shareSoon(target, renderDetails); renderApp(); again(); }
      } catch (error) { feedback.textContent = `Could not save: ${errorMessage(error)}`; save.disabled = false; }
    });
    edit.append(form);
    if ((room.getMember(session.userId)?.powerLevel ?? 0) >= 50) edit.append(picturePicker("Change group picture", async (file) => { if (await sendSecurePicture([roomId], file, "room")) again(); }));
    dialog.append(edit);
  }
  if (joined) {
    const actions = element("div", "room-info-actions");
    const action = (label: string, sign: IconName, run: () => void) => {
      const button = element("button", "text-button", label);
      button.type = "button";
      button.addEventListener("click", () => { dialog.close(); run(); });
      actions.append(withIcon(button, sign));
    };
    if (group && room.canInvite(session.userId)) action(inviteLinkPanel(target, room) ? "Add members or share an invite link" : "Add members", "user-plus", () => inviteForm(roomId));
    const muted = roomPushMuted(room);
    action(muted ? "Unmute alerts" : "Mute alerts", muted ? "bell" : "bell-slash", () => { if (muted) void muteRoom(room, null); else chooseMute(room); });
    action("Media and files", "image", () => showRoomMedia(room));
    action("Starred messages", "star", () => void showStarredMessages(roomId));
    const timerLabel = element("label", "room-info-timer", "Disappearing messages");
    const timer = element("select", "expiry-select");
    for (const [duration, label] of expiryChoices) {
      const option = element("option", "", label === "Off" ? "Off" : `After ${label}`);
      option.value = String(duration);
      timer.append(option);
    }
    timer.value = String(disappearingDuration(roomId));
    timer.addEventListener("change", () => { setExpiry(roomId, timer.value, timer.selectedOptions[0].textContent ?? ""); renderApp(); });
    timerLabel.append(timer);
    actions.append(withIcon(timerLabel, "timer"), element("small", "muted", "Only your own new messages, sent from this device."));
    dialog.append(actions);
  }
  if (group) dialog.append(element("h3", "", people));
  const list = element("ul", "member-list");
  const self = room.getMember(session.userId);
  const canKick = self && room.currentState.hasSufficientPowerLevelFor("kick", self.powerLevel);
  const manages = self && room.currentState.maySendStateEvent("m.room.power_levels", session.userId);
  const unverified = unverifiedMembers.get(roomId) || [];
  const deviceLists = new Map<string, HTMLElement>();
  for (const member of keyRecipients(room)) {
    const item = element("li", "member-row room-member");
    const heading = element("div", "room-member-heading");
    const memberLabel = element("span", "", member.userId === session.userId ? "You" : senderName(room, member.userId));
    if (member.powerLevel >= 50 && group) memberLabel.append(element("small", "admin-badge", "Admin"));
    if (member.membership === "invite") memberLabel.append(element("small", "muted", "Invited"));
    if (room.hasEncryptionStateEvent() && unverified.includes(member.userId)) {
      memberLabel.append(withIcon(element("small", "trust-unverified", trustLabel(false, member.userId === session.userId)), "warning"));
    }
    if (member.userId !== session.userId) memberLabel.append(element("small", "muted", member.userId));
    memberLabel.append(memberIdLine(member.userId, "ID "));
    heading.append(memberLabel);
    if (member.userId !== session.userId) {
      const block = element("button", "text-button", blocked(member.userId) ? "Unblock" : "Block");
      block.type = "button";
      block.ariaLabel = `${block.textContent} ${member.userId}`;
      block.addEventListener("click", async () => { await setBlocked(member.userId, !blocked(member.userId)); block.textContent = blocked(member.userId) ? "Unblock" : "Block"; block.ariaLabel = `${block.textContent} ${member.userId}`; });
      heading.append(block);
    }
    if (group && canKick && member.userId !== session.userId && self.powerLevel > member.powerLevel) {
      const remove = element("button", "text-button", "Remove");
      remove.type = "button";
      remove.ariaLabel = `Remove ${member.userId}`;
      remove.addEventListener("click", async () => {
        if (!await confirmAction("Remove member?", `${member.userId} will lose access to new messages in this ${what}. They may still have copies of older messages.`, "Remove member")) return;
        try {
          await target.kick(roomId, member.userId);
          if (client === target) { item.remove(); setStatus(`${member.userId} removed`); }
        } catch (error) { feedback.textContent = `Could not remove member: ${errorMessage(error)}`; }
      });
      heading.append(remove);
    }
    // Level 50 can do everything an admin does here except appoint admins, so whoever appointed them can undo it.
    if (group && manages && member.membership === "join" && member.userId !== session.userId && self.powerLevel > Math.max(member.powerLevel, 49)) {
      const isAdmin = member.powerLevel >= 50;
      const change = element("button", "text-button", isAdmin ? "Remove as admin" : "Make admin");
      change.type = "button";
      change.ariaLabel = isAdmin ? `Remove ${member.userId} as admin` : `Make ${member.userId} an admin`;
      change.addEventListener("click", async () => {
        if (!await confirmAction(isAdmin ? "Remove as admin?" : "Make admin?", isAdmin ? `${member.userId} stays in the group but can no longer manage it.` : `${member.userId} will be able to add and remove people, change the group's name and picture, and delete messages.`, isAdmin ? "Remove as admin" : "Make admin")) return;
        try { await target.setPowerLevel(roomId, member.userId, isAdmin ? 0 : 50); if (client === target) { setStatus(isAdmin ? `${member.userId} is no longer an admin` : `${member.userId} is now an admin`); again(); } }
        catch (error) { feedback.textContent = `Could not change admin: ${errorMessage(error)}`; }
      });
      heading.append(change);
    }
    const devices = element("div", "room-member-devices", "Loading devices…");
    deviceLists.set(member.userId, devices);
    item.append(heading, devices);
    list.append(item);
  }
  dialog.append(list, feedback);
  dialog.append(element("p", "muted", "The Android app blocks screenshots. The iPhone app and printing are logged here automatically. Browsers cannot detect every screenshot or recording."));
  const leave = element("button", "text-button menu-danger", group ? "Leave group" : "Leave chat");
  leave.type = "button";
  leave.addEventListener("click", () => { dialog.close(); void removeRoom(roomId); });
  dialog.append(withIcon(leave, "sign-out"));
  const crypto = target.getCrypto();
  if (crypto) void crypto.getUserDeviceInfo([...deviceLists.keys()], true).then(async (allDevices) => {
    for (const [userId, devices] of deviceLists) {
      if (!dialog.open || client !== target) return;
      const rows: HTMLElement[] = [];
      let locked = 0;
      for (const [deviceId, device] of allDevices.get(userId) || []) {
        if (userId === session.userId && deviceId === session.deviceId) continue;
        const trust = await crypto.getDeviceVerificationStatus(userId, deviceId);
        if (!trust?.signedByOwner) { locked++; continue; }
        const verified = trust.isVerified();
        const row = element("div", "room-device-row");
        row.append(withIcon(element("small", verified ? "trust-verified" : "trust-unverified", `${device.displayName || deviceId} · ${verified ? "Verified" : "Unverified"}`), verified ? "seal-check" : "warning"));
        if (!verified) {
          const verify = element("button", "text-button", "Verify device");
          verify.type = "button";
          verify.ariaLabel = `Verify ${userId} device ${deviceId}`;
          verify.addEventListener("click", () => { dialog.close(); void startDeviceVerification(userId, deviceId); });
          row.append(verify);
        }
        rows.push(row);
      }
      if (locked) rows.push(element("small", "muted", `${locked} old or unconfirmed sign-in${locked === 1 ? "" : "s"}: cannot read new messages`));
      devices.replaceChildren(...(rows.length ? rows : [element("small", "trust-verified", "No other devices to verify")]));
    }
  }).catch(() => { for (const devices of deviceLists.values()) devices.textContent = "Device list unavailable. Try again after reconnecting."; });
}

function showRoomWallpaper(roomId: string): void {
  const dialog = recoveryDialog("Room background");
  dialog.append(element("p", "", "Choose a background for this room. Your choice follows your account to other devices."));
  const choices = element("div", "wallpaper-choices");
  for (const [value, label] of [["default", "Default"], ["clay", "Warm clay"], ["paper", "Paper"], ["slate", "Slate"], ["midnight", "Midnight"]] as const) {
    const choice = element("button", `wallpaper-choice wallpaper-${value}${(roomWallpapers[roomId] || "default") === value ? " selected" : ""}`, label);
    choice.type = "button";
    choice.ariaLabel = `${label} background`;
    choice.addEventListener("click", async () => {
      choice.disabled = true;
      const rooms = { ...roomWallpapers };
      if (value === "default") delete rooms[roomId];
      else rooms[roomId] = value;
      if (await savePreference(roomWallpapersAccountData, { rooms })) { dialog.close(); setStatus(`${label} background saved`); }
      else choice.disabled = false;
    });
    choices.append(choice);
  }
  const custom = element("div", "wallpaper-custom");
  const colorLabel = element("label", "field-label", "Custom color");
  const color = element("input");
  color.type = "color";
  color.value = /^#[0-9a-fA-F]{6}$/.test(roomWallpapers[roomId] || "") ? roomWallpapers[roomId] : "#d39e80";
  colorLabel.append(color);
  const save = element("button", "primary", "Save custom color");
  save.type = "button";
  save.addEventListener("click", async () => {
    save.disabled = true;
    if (await savePreference(roomWallpapersAccountData, { rooms: { ...roomWallpapers, [roomId]: color.value } })) { dialog.close(); setStatus("Custom background saved"); }
    else save.disabled = false;
  });
  custom.append(colorLabel, save);
  dialog.append(choices, custom);
}

async function showStarredMessages(roomId: string): Promise<void> {
  const target = client;
  const room = target?.getRoom(roomId);
  if (!target || !room || room.getMyMembership() !== "join") return;
  const dialog = recoveryDialog("Starred messages");
  const list = element("div", "starred-list");
  const refs = starredMessages.filter((ref) => ref.roomId === roomId);
  if (!refs.length) list.append(element("p", "", "No starred messages in this room yet."));
  dialog.append(list);
  for (const ref of refs) {
    if (!dialog.open || client !== target) return;
    const row = element("div", "starred-row");
    row.append(element("small", "", ref.eventId));
    list.append(row);
    try {
      const raw = await target.fetchRoomEvent(ref.roomId, ref.eventId);
      if (!dialog.open || client !== target) return;
      const event = new sdk.MatrixEvent({ ...raw, room_id: ref.roomId, event_id: ref.eventId });
      await target.decryptEventIfNeeded(event);
      const starred = event.getOriginalContent().body;
      const body = event.isRedacted() ? "Message deleted" : !event.isEncrypted() ? "Message unavailable" : event.isDecryptionFailure() ? "Restore encrypted messages to read this message"
        : messageExpiry(event) && messageExpiry(event)! <= Date.now() ? "Message expired"
        : typeof starred === "string" ? starred : "Attachment";
      row.replaceChildren(element("strong", "", event.getSender() || "Unknown"), element("p", "", body.slice(0, 300)));
    } catch { row.replaceChildren(element("p", "", "Message unavailable")); }
    const remove = element("button", "text-button", "Remove star");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      remove.disabled = true;
      if (await savePreference(starredMessagesAccountData, { messages: starredMessages.filter((item) => item.roomId !== ref.roomId || item.eventId !== ref.eventId) })) row.remove();
      else remove.disabled = false;
    });
    row.append(remove);
  }
}

function showMessageInfo(room: Room, event: MatrixEvent): void {
  const eventId = event.getId();
  if (!eventId) return;
  const dialog = recoveryDialog("Message info");
  const pending = event.status === EventStatus.ENCRYPTING || event.status === EventStatus.SENDING || event.status === EventStatus.QUEUED;
  const failed = event.status === EventStatus.NOT_SENT || event.status === EventStatus.CANCELLED;
  const status = failed ? "Not delivered: sending failed" : pending ? "Sending" : "Delivered to the server";
  const readers = room.getJoinedMembers().filter((member) => member.userId !== currentSession?.userId && room.hasUserReadEvent(member.userId, eventId));
  const withoutReceipt = room.getJoinedMembers().filter((member) => member.userId !== currentSession?.userId && !room.hasUserReadEvent(member.userId, eventId));
  dialog.append(element("p", "", status), element("p", "", `Sent ${new Date(event.getTs()).toLocaleString()}`));
  if (readers.length) dialog.append(element("p", "", `Read by ${readers.map((member) => member.name || member.userId).join(", ")}`));
  if (withoutReceipt.length) dialog.append(element("p", "", `No read receipt from ${withoutReceipt.map((member) => member.name || member.userId).join(", ")}`));
  dialog.append(element("p", "muted", "Delivery to an individual device cannot be confirmed by this room. A read receipt appears when a member sends one."));
}

/** A phone refuses the microphone while the app is not on screen, for example just before it opens. */
async function visibleSoon(): Promise<void> {
  for (const end = Date.now() + 15_000; document.hidden && Date.now() < end;) await new Promise((resolve) => setTimeout(resolve, 100));
}

function microphoneProblem(error: unknown): string {
  const reason = String(error);
  if (/NotFound/.test(reason)) return "No microphone found. Connect one, then call again.";
  if (/NotReadable|Abort/.test(reason)) return "The microphone could not start. Close other apps that use it, check your device's privacy settings, then call again.";
  return "Allow the microphone for AnomyChat in your phone or browser settings, then call again.";
}

/** While hidden, the phone's own alert rings. Once the app shows the call, it takes over. */
async function ringsHere(): Promise<boolean> {
  return document.hidden ? !nativePushEnabled(currentSession?.userId || "") : takeOverRinging();
}

/** Calls declined on a phone where the app was not running. */
const turnedDown = new WeakSet<sdk.MatrixCall>();
/** When each ringing call started, so an answer or decline is never used for a later call. */
const callStarts = new Map<string, number>();

function showCall(call: sdk.MatrixCall, incoming: boolean, requestedVideo?: boolean): void {
  const video = requestedVideo ?? call.type === "video";
  const dialog = recoveryDialog(`${incoming ? "Incoming" : "Starting"} ${video ? "video" : "voice"} call`, false, true);
  dialog.classList.add("call-dialog", video ? "video-call" : "voice-call");
  const callRoom = client?.getRoom(call.roomId);
  const roomName = callRoom ? roomTitle(callRoom, currentSession?.userId) : "conversation";
  const personId = incoming ? call.getOpponentMember()?.userId : callRoom?.getJoinedMembers().find((member) => member.userId !== currentSession?.userId)?.userId;
  const person = personId ? senderName(callRoom, personId) : roomName;
  dialog.querySelector("h2")!.textContent = person;
  const feedback = element("p", "call-feedback", incoming ? `Incoming ${video ? "video" : "voice"} call` : "Calling…");
  const timer = element("p", "call-timer");
  let connectedAt: number | null = null;
  let note = "";
  let mediaError: unknown;
  let giveUp: ReturnType<typeof setTimeout> | undefined;
  /** Someone answered, but no sound path was found. The reason keeps it out of the call times. */
  const hangUp = () => call.hangup((connectedAt === null && call.state === CallState.Connecting ? notConnected : CallErrorCode.UserHangup) as CallErrorCode, false);
  let noteUntil = 0;
  /** Shows a short message, then returns to the call's state. */
  const say = (text: string) => { note = text; noteUntil = Date.now() + 4000; feedback.textContent = text; };
  const ringButton = element("button", "ringtone-unlock", "Tap to play ringtone");
  ringButton.type = "button";
  ringButton.hidden = true;
  ringButton.addEventListener("click", () => {
    void startRingtone(waiting).then((started) => { ringButton.hidden = started; });
  });
  const waiting = openCalls().length > 0;
  // In the background the phone's own call alert rings instead.
  const ring = async () => {
    if (!incoming || call.state !== CallState.Ringing || !await ringsHere() || call.state !== CallState.Ringing || !ringtoneEnabled()) return;
    void startRingtone(waiting).then((started) => {
      if (call.state !== CallState.Ringing) { stopRingtone(); return; }
      ringButton.hidden = started;
    });
  };
  void ring();
  document.addEventListener("visibilitychange", ring);
  const remote = document.createElement(video ? "video" : "audio");
  remote.autoplay = true;
  remote.controls = false;
  remote.className = video ? "call-video" : "call-audio";
  remote.ariaLabel = "Remote call media";
  if (remote instanceof HTMLVideoElement) { remote.playsInline = true; noPlaceholder(remote); }
  const local = element("video", "call-local-video");
  local.autoplay = true;
  local.muted = true;
  local.playsInline = true;
  local.ariaLabel = "Your camera preview";
  noPlaceholder(local);
  const sharedScreen = element("video", "call-shared-screen");
  noPlaceholder(sharedScreen);
  sharedScreen.autoplay = true;
  sharedScreen.playsInline = true;
  sharedScreen.muted = true;
  sharedScreen.hidden = true;
  sharedScreen.ariaLabel = "Shared screen";
  const media = element("div", "call-media");
  const face = pictureAvatar(callRoom && personId ? pictureEvent(callRoom, "profile", personId) : undefined, person.replace(/^@/, "").slice(0, 1).toUpperCase(), "");
  face.className = "call-person-avatar";
  media.append(face);
  media.append(remote);
  if (video) media.append(sharedScreen);
  if (video) media.append(local);
  const controls = element("div", "call-controls");
  const control = callControl;
  const updateControl = updateCallControl;
  const play = element("button", "call-control", "Play media");
  play.type = "button";
  withIcon(play, "play-fill");
  play.hidden = true;
  const startPlayback = async () => {
    try { await remote.play(); play.hidden = true; }
    catch (error) {
      // Other errors only mean the stream was replaced while starting.
      if ((error as Error).name !== "NotAllowedError") return;
      play.hidden = false;
      say("Tap Play media to hear and see the call.");
    }
  };
  play.addEventListener("click", () => void startPlayback());
  remote.addEventListener("playing", () => { play.hidden = true; });
  const mic = control("Mute", "microphone");
  mic.addEventListener("click", async () => {
    mic.disabled = true;
    try {
      const muted = await call.setMicrophoneMuted(!call.isMicrophoneMuted());
      updateControl(mic, muted ? "Unmute" : "Mute", muted ? "microphone-slash" : "microphone");
      mic.classList.toggle("muted", muted);
    } catch (error) { say(`Microphone control failed: ${errorMessage(error)}`); }
    finally { mic.disabled = view.held(); }
  });
  const camera = control("Camera off", "video-camera", "call-control", "Video");
  camera.addEventListener("click", async () => {
    camera.disabled = true;
    try {
      const muted = await call.setLocalVideoMuted(!call.isLocalVideoMuted());
      updateControl(camera, muted ? "Camera on" : "Camera off", muted ? "video-camera-slash" : "video-camera", "Video");
      camera.classList.toggle("muted", muted);
      refreshMedia();
    } catch (error) { say(`Camera control failed: ${errorMessage(error)}`); }
    finally { camera.disabled = view.held(); }
  });
  const flip = control("Flip camera", "camera-rotate", "call-control", "Flip");
  const showFlip = flipButton(flip, () => callClient, () => call.localUsermediaStream, () => !view.held() && !call.isLocalVideoMuted() && call.state !== CallState.Ended, (stream) => call.updateLocalUsermediaStream(stream), (error) => {
    if (error) say(`Could not switch camera: ${errorMessage(error)}`);
    local.srcObject = null;
    refreshMedia();
  });
  const share = control("Share screen", "monitor-arrow-up", "call-control", "Share");
  share.addEventListener("click", async () => {
    share.disabled = true;
    try {
      const enabled = await call.setScreensharingEnabled(!call.localScreensharingStream);
      updateControl(share, enabled ? "Stop sharing" : "Share screen", "monitor-arrow-up", enabled ? "Stop" : "Share");
      say(enabled ? "You are sharing your screen" : "Screen sharing stopped");
    } catch (error) { say(`Screen sharing failed: ${errorMessage(error)}`); }
    finally { share.disabled = view.held(); }
  });
  const end = control(incoming ? "Decline" : "End call", "phone-disconnect-fill", "hangup-button", incoming ? "Decline" : "End");
  end.addEventListener("click", () => {
    stopRingtone();
    ringButton.hidden = true;
    if (incoming && call.state === CallState.Ringing) { call.reject(); stopOtherRinging(); }
    else hangUp();
    dialog.close();
  });
  const callClient = client;
  const view: LiveCall = {
    name: person, roomId: call.roomId, video,
    since: () => connectedAt,
    live: () => [CallState.InviteSent, CallState.CreateAnswer, CallState.Connecting, CallState.Connected].includes(call.state),
    held: () => call.isRemoteOnHold(),
    hold: async (on) => {
      if (connectedAt === null || call.state === CallState.Ended || call.isRemoteOnHold() === on) return;
      if (on && call.localScreensharingStream) {
        await call.setScreensharingEnabled(false);
        updateControl(share, "Share screen", "monitor-arrow-up", "Share");
      }
      // A phone call can take the microphone or camera away for good.
      if (!on && callClient && call.localUsermediaStream?.getTracks().some((track) => track.readyState === "ended")) await callClient.getMediaHandler().updateLocalUsermediaStreams();
      call.setRemoteOnHold(on);
      remote.muted = on;
      if (!on) refreshMedia();
    },
    // Closing and reopening puts this window above the other call.
    raise: () => { if (dialog.isConnected && openCalls().some((item) => item !== view)) openCallWindow(dialog); },
    end: () => { if (call.state !== CallState.Ended) hangUp(); finish(); },
    refresh: () => {
      const held = view.held();
      const other = otherCall(view);
      dialog.classList.toggle("on-hold", held || call.isLocalOnHold());
      // The room's encrypted name can arrive after the call.
      const roomName = callRoom ? roomTitle(callRoom, currentSession?.userId) : "";
      const place = person === roomName ? "" : roomName;
      mic.hidden = shrink.hidden = incoming && call.state === CallState.Ringing;
      timer.textContent = [connectedAt === null ? "" : callTime(Date.now() - connectedAt), place].filter(Boolean).join(" · ");
      hold.hidden = connectedAt === null;
      swap.hidden = connectedAt === null || other?.since() == null;
      updateControl(hold, held ? "Resume call" : "Hold call", held ? "play-fill" : "pause-fill", held ? "Resume" : "Hold");
      hold.classList.toggle("muted", held);
      for (const button of [mic, camera, flip, share]) button.disabled = held;
      if (connectedAt === null || call.state === CallState.Ended) return;
      feedback.textContent = Date.now() < noteUntil ? note
        : held ? "On hold"
        : call.isLocalOnHold() ? `${person} put you on hold`
        : call.state !== CallState.Connected ? "Reconnecting…"
        : other?.held() ? `Connected · ${other.name} on hold` : "Connected";
    },
  };
  const tick = setInterval(() => view.refresh(), 1000);
  const finish = () => {
    clearInterval(tick);
    stopRingtone();
    document.removeEventListener("visibilitychange", ring);
    if (ringingCall?.call === call) ringingCall = null;
    if (dialog.open) dialog.close();
    removeCall(view);
    if (!openCalls().length) resetCamera(callClient);
  };
  const hold = control("Hold call", "pause-fill", "call-control", "Hold");
  hold.addEventListener("click", () => { hold.disabled = true; void setHold(view, !view.held()).catch((error) => say(`Hold failed: ${errorMessage(error)}`)).finally(() => { hold.disabled = false; }); });
  const swap = control("Swap calls", "arrows-left-right", "call-control", "Swap");
  swap.addEventListener("click", () => { swap.disabled = true; void swapCalls(view).catch((error) => say(`Swap failed: ${errorMessage(error)}`)).finally(() => { swap.disabled = false; }); });
  /** Stops this account's other phones and browsers from ringing. */
  const stopOtherRinging = () => { stopNativeRinging(); if (callClient) void ringRoom(callClient, call.roomId, { state: "answered" }); };
  let answers: HTMLButtonElement[] = [];
  if (incoming) {
    const answerButton = element("button", "answer-button", waiting ? "Hold & answer" : video ? "Answer video" : "Answer voice");
    const endAndAnswer = element("button", "answer-button end-answer", "End & answer");
    endAndAnswer.type = "button";
    endAndAnswer.hidden = !waiting;
    withIcon(answerButton, video ? "video-camera" : "phone-fill");
    answers = [answerButton, endAndAnswer];
    answerButton.type = "button";
    const answer = async (endOther: boolean) => {
      const other = otherCall(view);
      try { if (other && endOther) other.end(); else if (other) await holdForCall(other); }
      catch (error) { feedback.textContent = `Could not hold the other call: ${errorMessage(error)}`; return; }
      if (call.state !== CallState.Ringing) return;
      stopRingtone();
      ringButton.hidden = true;
      for (const button of answers) button.hidden = true;
      updateControl(end, "End call", "phone-disconnect-fill", "End");
      feedback.textContent = "Connecting…";
      stopOtherRinging();
      try {
        // Asked first: once answering fails, the caller can no longer be told.
        await visibleSoon();
        if (call.state !== CallState.Ringing) return;
        const media = callClient?.getMediaHandler();
        media?.stopUserMediaStream(await media.getUserMediaStream(true, false, false));
        if (call.state !== CallState.Ringing) return;
      } catch (error) { if (call.state === CallState.Ringing) call.reject(); setStatus(microphoneProblem(error)); return; }
      try { await call.answer(true, video); }
      catch (error) {
        feedback.textContent = `Call failed: ${errorMessage(error)}`;
        if (call.state === CallState.Ringing) answerButton.hidden = false;
      }
    };
    answerButton.addEventListener("click", () => void answer(false));
    endAndAnswer.addEventListener("click", () => void answer(true));
    controls.append(answerButton, endAndAnswer);
    ringingCall = { call, roomId: call.roomId, answer: () => answerButton.click(), decline: () => end.click() };
  }
  const speaker = control("Speaker on", "speaker-simple-high", "call-control", "Speaker");
  speakerButton(speaker, (on) => { updateControl(speaker, on ? "Speaker off" : "Speaker on", "speaker-simple-high", "Speaker"); speaker.classList.toggle("on", on); }, (error) => say(errorMessage(error)));
  controls.append(play, mic, speaker, hold, swap);
  if (video) {
    controls.append(camera);
    media.append(flip);
    if (typeof navigator.mediaDevices?.getDisplayMedia === "function") controls.append(share);
  }
  controls.append(end);
  dialog.append(feedback, timer, ringButton, media, controls);
  const shrink = canShrink(dialog);
  let remoteFeed: typeof call.remoteUsermediaFeed;
  /** Until they answer, your own camera fills the window. Without their picture, their profile picture is shown. */
  const showPictures = () => {
    if (!(remote instanceof HTMLVideoElement)) return;
    media.classList.toggle("calling", connectedAt === null && Boolean(call.localUsermediaStream?.getVideoTracks().length) && !call.isLocalVideoMuted());
    local.hidden = !call.localUsermediaStream?.getVideoTracks().length;
    media.classList.toggle("no-picture", !remote.videoWidth || remoteFeed?.isVideoMuted() !== false);
  };
  remote.addEventListener("resize", showPictures);
  remote.addEventListener("playing", showPictures);
  const refreshMedia = () => {
    if (remoteFeed !== call.remoteUsermediaFeed) {
      remoteFeed = call.remoteUsermediaFeed;
      remoteFeed?.on(CallFeedEvent.MuteStateChanged, showPictures);
    }
    showPictures();
    const remoteStream = call.remoteUsermediaStream;
    if (remote.srcObject !== remoteStream) remote.srcObject = remoteStream || null;
    if (video && local.srcObject !== call.localUsermediaStream) {
      local.srcObject = call.localUsermediaStream || null;
      if (local.srcObject) void local.play().catch(() => {});
    }
    if (video) { mirrorOwn(local, call.localUsermediaStream); showFlip(); }
    if (video) {
      const screenStream = call.remoteScreensharingStream;
      sharedScreen.hidden = !screenStream;
      remote.classList.toggle("with-screen", Boolean(screenStream));
      if (sharedScreen.srcObject !== (screenStream || null)) sharedScreen.srcObject = screenStream || null;
      if (screenStream) void sharedScreen.play().catch(() => { play.hidden = false; });
    }
    if (remoteStream && remote.paused) void startPlayback();
  };
  remote.addEventListener("click", () => void startPlayback());
  call.on(sdk.CallEvent.FeedsChanged, refreshMedia);
  call.on(sdk.CallEvent.State, (state) => {
    if (state !== CallState.Ringing) { stopRingtone(); ringButton.hidden = true; if (ringingCall?.call === call) { ringingCall = null; stopNativeRinging(); } }
    if (state !== CallState.Ringing) for (const button of answers) button.hidden = true;
    if (state === CallState.Ended) { ended(); return; }
    if (state === CallState.Connected && connectedAt === null) { connectedAt = Date.now(); showPictures(); callConnected(); keepQuiet(); }
    else if (state === CallState.Connecting && connectedAt === null) {
      feedback.textContent = "Connecting…";
      giveUp ??= setTimeout(() => { if (connectedAt === null && call.state !== CallState.Ended) hangUp(); }, 30_000);
    }
    callsChanged();
    refreshMedia();
  });
  // Stops "New message" alerts for the call's own signals.
  let quiet: ReturnType<typeof setInterval> | undefined;
  const keepQuiet = () => {
    const tell = () => { if (callClient) void ringRoom(callClient, call.roomId, { state: "busy" }); };
    tell();
    quiet = setInterval(tell, 60_000);
  };
  const ended = () => {
    const declined = !incoming && connectedAt === null && (turnedDown.has(call) || call.hangupParty === CallParty.Remote);
    clearInterval(quiet);
    clearTimeout(giveUp);
    if (connectedAt !== null && callClient) void ringRoom(callClient, call.roomId, { state: "over" });
    setStatus(call.hangupReason === CallErrorCode.NoUserMedia ? microphoneProblem(mediaError) : connectedAt !== null ? `Call ended · ${callTime(Date.now() - connectedAt)}` : (call.hangupReason as string) === notConnected ? "The call could not connect. Check the internet on both sides, then try again." : declined ? `${person} declined or is on another call` : "Call ended");
    finish();
  };
  // Both people called at once: the library continues with the other call.
  call.on(sdk.CallEvent.Replaced, (next) => { finish(); showCall(next, false, video); });
  call.on(sdk.CallEvent.LocalHoldUnhold, callsChanged);
  call.on(sdk.CallEvent.Error, (error) => { mediaError = error; say(`Call error: ${error.message}`); });
  dialog.addEventListener("cancel", (event) => event.preventDefault());
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    if (incoming && call.state === CallState.Ringing) call.reject();
    else if (call.state !== CallState.Ended) hangUp();
    finish();
  });
  addCall(view);
  refreshMedia();
  if (incoming && wantedCall && wantedCall.roomId === call.roomId && Date.now() < wantedCall.until) {
    const mine = (callStarts.get(call.callId) ?? 0) <= wantedCall.at;
    wantedCall = null;
    if (mine) ringingCall?.answer();
  }
}

/** Declined on the ringing screen before this app had loaded the call. */
let declinedAlert: { alias: string; at: number } | null = null;
let ringingCall: { call: sdk.MatrixCall; roomId: string; answer: () => void; decline: () => void } | null = null;
// A call answered from an alert before this app had loaded it.
let wantedCall: { roomId: string; until: number; at: number } | null = null;

function answerFromAlert(roomId: string, at: number): void {
  if (ringingCall?.roomId === roomId) { ringingCall.answer(); return; }
  if (openCalls().length >= maxOpenCalls || openCalls().some((call) => call.roomId === roomId)) return;
  const room = client?.getRoom(roomId);
  if (room && client && groupCallPeople(client, roomId).length) { showGroupRing(room, false); return; }
  const wanted = { roomId, until: Date.now() + 30000, at };
  wantedCall = wanted;
  setStatus("Connecting the call…");
  setTimeout(() => { if (wantedCall === wanted) { wantedCall = null; setStatus("That call has ended."); updateCallOnly(); } }, 30000);
}

const rangAt = new Map<string, number>();
/** At most one ring a minute per room, so nobody can keep a phone ringing. */
function mayRing(roomId: string): boolean {
  if (Date.now() - (rangAt.get(roomId) ?? 0) < 60_000) return false;
  rangAt.set(roomId, Date.now());
  return true;
}
let groupRing: { roomId: string; refresh: () => void; close: () => void } | null = null;
function closeGroupRing(): void { groupRing?.close(); }

function groupCallStarted(room: Room): void {
  const target = client;
  const ownId = currentSession?.userId;
  if (!target || !ownId || room.getMyMembership() !== "join" || !room.hasEncryptionStateEvent()) return;
  const wanted = wantedCall?.roomId === room.roomId && Date.now() < wantedCall.until;
  if (wanted) wantedCall = null;
  const starter = groupCallStartedBy(target, room, 45_000);
  if (!wanted && (!starter || starter === ownId || blocked(starter))) return;
  if (openCalls().length || groupRing || (!wanted && (room.getJoinedMemberCount() > maxGroupCallSize || roomPushMuted(room) || !mayRing(room.roomId)))) { setStatus(`Group call started in ${roomTitle(room, ownId)}`); return; }
  showGroupRing(room, !wanted);
}

/** Shows who started a group call and who is in it, before joining. */
function showGroupRing(room: Room, ringing: boolean): void {
  const target = client;
  if (!target || groupRing) return;
  const names = () => groupCallPeople(target, room.roomId).map((id) => senderName(room, id));
  const people = names();
  const dialog = recoveryDialog(ringing ? `${people[0]} is calling` : "Group call", false, true);
  dialog.classList.add("group-ring");
  const list = element("ul", "group-ring-people");
  const count = element("p", "muted");
  const timeout = ringing ? setTimeout(() => dialog.close(), 45_000) : undefined;
  const refresh = () => {
    const now = names();
    if (!now.length) { dialog.close(); setStatus("The group call ended."); return; }
    count.textContent = `${now.length} in the call now`;
    list.replaceChildren(...now.map((name) => element("li", "", name)));
  };
  dialog.append(element("p", "", `Group call in ${roomTitle(room, currentSession?.userId)}`), count, list);
  const actions = element("div", "group-ring-actions");
  for (const [label, video] of [["Join with voice", false], ["Join with video", true]] as const) {
    const join = element("button", "primary", label);
    join.type = "button";
    join.addEventListener("click", () => { dialog.close(); void enterGroupCall(room, video); });
    actions.append(join);
  }
  const later = element("button", "text-button", "Not now");
  later.type = "button";
  later.addEventListener("click", () => { dialog.close(); stopNativeRinging(); void ringRoom(target, room.roomId, { state: "answered" }); });
  dialog.append(actions, later);
  const ring = async () => { if (ringing && await ringsHere() && dialog.open && ringtoneEnabled()) void startRingtone(); };
  document.addEventListener("visibilitychange", ring);
  dialog.addEventListener("close", () => { clearTimeout(timeout); document.removeEventListener("visibilitychange", ring); stopRingtone(); groupRing = null; updateCallOnly(5000); });
  groupRing = { roomId: room.roomId, refresh, close: () => dialog.close() };
  refresh();
  if (dialog.open) { void ring(); updateCallOnly(); }
}

function isSmallRoom(room: Room): boolean {
  return room.getJoinedMemberCount() <= maxGroupCallSize;
}

/** Small rooms that prove the invited people know this account, so their phones may ring. */
function sharedRooms(target: MatrixClient, room: Room): string[] {
  const found = new Set<string>();
  for (const { userId } of room.getMembersWithMembership("invite")) {
    const shared = target.getRooms().find((item) => item !== room && item.getMyMembership() === "join" && isSmallRoom(item) && item.getMember(userId)?.membership === "join");
    if (shared) found.add(shared.roomId);
  }
  return [...found];
}

async function enterGroupCall(room: Room, video: boolean): Promise<void> {
  const target = client;
  const ownId = currentSession?.userId;
  if (!target || !ownId) return;
  const joining = groupCallPeople(target, room.roomId).length > 0;
  try {
    await requireKnownIdentities(target, room);
    if (!roomAllowsCalls(target, room, ownId) && !await allowCallsInRoom(target, room)) { setStatus("Ask a room admin to allow calls in this room."); return; }
    let ringing: Promise<string> | null = null;
    const alone = () => { if (!joining) void ringing?.then((ring) => ringRoom(target, room.roomId, { state: "missed", ring })); };
    if (!await joinGroupCall(target, room, video, roomTitle(room, ownId), (userId) => senderName(room, userId), setStatus, alone)) return;
    stopNativeRinging();
    ringing = ringRoom(target, room.roomId, joining ? { state: "answered" } : { video, ...(isCallRoom(room) ? { shared: sharedRooms(target, room) } : {}) });
  } catch (error) { setStatus(`Call failed: ${errorMessage(error)}`); }
}

async function startCall(roomId: string, video: boolean): Promise<void> {
  const target = client;
  const room = target?.getRoom(roomId);
  if (!target || !room?.hasEncryptionStateEvent() || room.getJoinedMemberCount() !== 2) return;
  if (openCalls().length || inGroupCall()) { setStatus("Finish the current call first."); return; }
  if (!target.supportsVoip()) { setStatus("This browser does not support voice and video calls."); return; }
  const call = target.createCall(roomId);
  if (!call) { setStatus("Could not create a call in this browser."); return; }
  showCall(call, false, video);
  let picked = false;
  let ringing: Promise<string> | null = null;
  const watch = setInterval(async () => {
    if (call.state !== CallState.InviteSent || !ringing) return;
    if (await ringDeclined(target, roomId, await ringing) && call.state === CallState.InviteSent) { turnedDown.add(call); call.hangup(CallErrorCode.UserHangup, false); }
  }, 3000);
  call.on(sdk.CallEvent.State, (state) => {
    if ([CallState.Connecting, CallState.Connected, CallState.Ended].includes(state)) clearInterval(watch);
    if (state === CallState.Connecting || state === CallState.Connected) picked = true;
    else if (state === CallState.Ended && ringing && !picked && !turnedDown.has(call) && call.hangupParty !== CallParty.Remote && call.hangupReason !== CallErrorCode.Replaced) void ringing.then((ring) => ringRoom(target, roomId, { state: "missed", ring }));
  });
  try {
    if (video) await call.placeVideoCall();
    else await call.placeVoiceCall();
    if (call.state !== CallState.Ended) ringing = ringRoom(target, roomId, { video });
  } catch (error) {
    if (call.state !== CallState.Ended) call.hangup(CallErrorCode.UserHangup, false);
    setStatus(`Call failed: ${errorMessage(error)}`);
  }
}

function showRecoveryKey(key: string, note: string, phrase?: string): void {
  const dialog = recoveryDialog("Save your Matrix recovery key", false);
  dialog.append(
    element("p", "", note),
    element("p", "", "Store this key somewhere safe. It is shown once and is needed to restore encrypted message history after signing in on a new device."),
  );
  const value = element("code", "recovery-value", key);
  if (phrase) {
    dialog.append(element("p", "", "Your 20-character phrase also restores this backup. Keep it private and unique; the full key below is a stronger fallback."));
    const phraseValue = element("code", "recovery-value", phrase);
    const copyPhrase = element("button", "primary", "Copy 20-character phrase");
    copyPhrase.type = "button";
    copyPhrase.addEventListener("click", async () => { await navigator.clipboard.writeText(phrase); copyPhrase.textContent = "Copied"; });
    dialog.append(phraseValue, copyPhrase);
  }
  const copy = element("button", "primary", "Copy key");
  copy.type = "button";
  copy.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(key); copy.textContent = "Copied"; }
    catch { setStatus("Clipboard unavailable. Select and copy the key manually."); }
  });
  const done = element("button", "text-button", "I saved the key");
  done.type = "button";
  done.addEventListener("click", () => dialog.close());
  dialog.append(value, copy, done);
}

function recoverySetupOptions(afterLogin = false): void {
  const dialog = recoveryDialog(afterLogin ? "Protect your messages" : "Set up encrypted recovery");
  if (afterLogin) dialog.append(element("p", "", "Set up recovery once, and you can read all your earlier messages after signing in on a new phone or after signing out."));
  dialog.append(element("p", "", "Choose a recovery key or a shorter 20-character phrase. Both are generated on this device and are too random to guess."));
  const random = element("button", "primary", "Use random recovery key");
  random.type = "button";
  random.addEventListener("click", () => { dialog.close(); void setupRecovery(); });
  const form = element("form", "recovery-form");
  const label = element("label", "field-label", "Your 20-character phrase");
  const input = element("input");
  input.type = "text";
  // Never typed by hand: whoever copies the backup could guess a chosen phrase offline.
  input.readOnly = true;
  const randomPhrase = element("button", "text-button", "Generate another");
  randomPhrase.type = "button";
  const generate = () => {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    input.value = Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) => alphabet[byte & 63]).join("");
  };
  generate();
  randomPhrase.addEventListener("click", generate);
  const save = element("button", "primary", "Use 20-character phrase");
  save.type = "submit";
  label.append(input);
  form.append(label, randomPhrase, save);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const phrase = input.value;
    input.value = "";
    dialog.close();
    void setupRecovery(phrase);
  });
  dialog.append(random, form);
}

async function setupRecovery(passphrase?: string): Promise<void> {
  const target = client;
  const crypto = target?.getCrypto();
  if (!target || !crypto) return;
  let generatedKey: Awaited<ReturnType<typeof crypto.createRecoveryKeyFromPassphrase>> | null = null;
  setStatus("Setting up encrypted key backup…");
  try {
    if (await crypto.getKeyBackupInfo() || await target.secretStorage.getKey()) {
      setStatus("Recovery data already exists for this account.");
      void lostRecoveryKey();
      return;
    }
    generatedKey = await crypto.createRecoveryKeyFromPassphrase(passphrase);
    if (!generatedKey.encodedPrivateKey) throw new Error("Could not generate a recovery key.");
    await crypto.bootstrapSecretStorage({
      createSecretStorageKey: async () => generatedKey!,
      setupNewKeyBackup: true,
    });
    if (client !== target) return;
    setStatus("Encrypted key backup is enabled. Save your recovery key now.");
    showRecoveryKey(generatedKey.encodedPrivateKey, "Recovery is set up for messages backed up from this device onward. Messages from before setup may still be unavailable.", passphrase);
  } catch (error) {
    if (client !== target) return;
    if ((error as { errcode?: string }).errcode === "COM.ANOMYCHAT.KEY_RESET_NOT_ALLOWED") { void lostRecoveryKey(); return; }
    setStatus(`Recovery setup failed: ${errorMessage(error)}`);
    if (generatedKey?.encodedPrivateKey && await target.secretStorage.getKey().catch(() => null)) {
      showRecoveryKey(generatedKey.encodedPrivateKey, "Setup stopped partway through. Save this key before trying again.", passphrase);
    }
  } finally {
    temporaryRecoveryKey = null;
    if (client === target) void refreshRecoveryState(target);
  }
}

async function lostRecoveryKey(): Promise<void> {
  const target = client;
  const userId = target?.getUserId();
  if (!target || !userId) return;
  let loss: RecoveryLoss;
  try { loss = await recoveryLoss(target); }
  catch (error) { setStatus(`Could not check recovery: ${errorMessage(error)}`); return; }
  if (client !== target) return;
  const nothingLost = !loss.identity && !loss.messages;
  let failed = false;
  const dialog = recoveryDialog(nothingLost ? "Make a new recovery key" : "Lost your recovery key?");
  const form = element("form", "recovery-form");
  const password = element("input");
  password.type = "password";
  password.autocomplete = "current-password";
  password.placeholder = "Account password";
  password.ariaLabel = "Account password";
  password.required = true;
  if (nothingLost) {
    dialog.append(element("p", "", "This device is unlocked, so you keep all your messages. Your old recovery key stops working."));
  } else {
    dialog.append(
      element("p", "", "First check your other phones and browsers. If one is still signed in and unlocked, use this option there instead and you lose nothing."),
      element("p", "", "Starting over makes a new key. Older messages that this device cannot read now are lost for good."),
      element("p", "", "If this device was never unlocked, your administrator must allow it first. This stops someone who only knows your password."),
    );
    if (loss.identity) dialog.append(element("p", "", "Your contacts will see that your security identity changed and must accept it before they can message you. Your other devices will need the new key."));
    form.append(password);
  }
  const submit = element("button", nothingLost ? "primary" : "danger-button", nothingLost ? "Make new key" : "Start over");
  submit.type = "submit";
  const feedback = element("p", "status");
  form.append(submit, feedback);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    feedback.textContent = "Making a new recovery key…";
    try {
      const reset = nothingLost ? { allowed: true } : await keyResetAllowed(target);
      if (!reset.allowed) {
        feedback.textContent = reset.code
          ? `We asked your administrator. Tell them this code: ${reset.code}. Once they allow it, press Start over again on this device within 24 hours.`
          : "Too many people are waiting. Ask your administrator to clear the list, then try again.";
        submit.disabled = false;
        return;
      }
    } catch (error) {
      feedback.textContent = errorMessage(error);
      submit.disabled = false;
      return;
    }
    const auth = nothingLost ? undefined : passwordAuth(userId, password.value);
    password.value = "";
    try {
      // Checked again, so a retry after a partial failure keeps what already succeeded.
      if (failed) loss = await recoveryLoss(target);
      const key = await replaceRecoveryKey(target, loss, auth);
      if (client !== target) return;
      dialog.close();
      setStatus("Your new recovery key is ready. Save it now.");
      showRecoveryKey(key, "This replaces your old recovery key.");
      void loadDetails(target);
    } catch (error) {
      failed = true;
      const wrongPassword = (error as { errcode?: string }).errcode === "M_FORBIDDEN";
      feedback.textContent = wrongPassword ? "Wrong password. Nothing was changed." : `Could not finish: ${errorMessage(error)} Try again.`;
      submit.disabled = false;
    } finally {
      temporaryRecoveryKey = null;
      if (client === target) { void refreshRecoveryState(target); scheduleTrustRefresh(); }
    }
  });
  dialog.append(form);
}

function requestRecoveryKey(afterLogin = false): void {
  const target = client;
  const crypto = target?.getCrypto();
  if (!target || !crypto) return;
  const dialog = recoveryDialog(afterLogin ? "Unlock your earlier messages" : "Restore encrypted messages");
  dialog.append(element("p", "", afterLogin
    ? "Welcome back. Enter your recovery key or 20-character phrase to unlock this device. Until you do (or verify it from another device you are signed in on), it cannot send or receive encrypted messages — this protects you if someone else learns your password."
    : "Enter your Matrix recovery key or, if you set one up, your 20-character phrase. It stays in memory only during this restore."));
  const form = element("form", "recovery-form");
  const input = element("input");
  input.type = "password";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.required = true;
  input.placeholder = "Recovery key or 20-character phrase";
  input.ariaLabel = "Matrix recovery key or phrase";
  const submit = element("button", "primary", "Restore messages");
  submit.type = "submit";
  const feedback = element("p", "status");
  form.append(input, submit, feedback);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    submit.disabled = true;
    feedback.textContent = "Restoring encrypted messages…";
    try {
      const stored = await target.secretStorage.getKey();
      if (!stored) throw new Error("No recovery backup exists for this account.");
      // Allow pasted keys with spaces or line breaks.
      const raw = input.value.trim();
      const compact = raw.replace(/\s+/g, "");
      const entered = /^[A-Za-z0-9_-]{20}$/.test(compact) ? compact : raw;
      input.value = "";
      const passphrase = stored[1].passphrase;
      // Without these the server could have replaced the key details with weaker ones.
      if (!stored[1].mac || !stored[1].iv) throw new Error("The server's recovery details are incomplete.");
      if (passphrase && passphrase.iterations < 100_000) throw new Error("The server's recovery details are too weak to trust.");
      const key = /^[A-Za-z0-9_-]{20}$/.test(entered) && passphrase?.algorithm === "m.pbkdf2"
        ? await deriveRecoveryKeyFromPassphrase(entered, passphrase.salt, passphrase.iterations, passphrase.bits)
        : decodeRecoveryKey(entered);
      if (!await target.secretStorage.checkKey(key, stored[1])) throw new Error("That recovery key or phrase does not match this account.");
      temporaryRecoveryKey = { id: stored[0], key };
      await crypto.loadSessionBackupPrivateKeyFromSecretStorage();
      const backup = await crypto.checkKeyBackupAndEnable();
      if (!backup || (!backup.trustInfo.trusted && !backup.trustInfo.matchesDecryptionKey)) {
        throw new Error("The server backup could not be trusted with this recovery key.");
      }
      const result = await crypto.restoreKeyBackup();
      if (client !== target) return;
      dialog.close();
      setStatus(`Recovery finished: ${result.imported} message keys restored.`);
      await ensureCrossSigning(target, target.getUserId() || "", { fromSecretStorage: true });
      await refreshRecoveryState(target);
      void loadDetails(target);
      renderApp();
    } catch (error) {
      feedback.textContent = `Restore failed: ${errorMessage(error)}`;
      submit.disabled = false;
    } finally {
      temporaryRecoveryKey = null;
    }
  });
  const lost = element("button", "text-button", "Lost your recovery key?");
  lost.type = "button";
  lost.addEventListener("click", () => { dialog.close(); void lostRecoveryKey(); });
  dialog.append(form, lost);
  if (afterLogin) {
    const later = element("button", "text-button", "Later");
    later.type = "button";
    later.addEventListener("click", () => dialog.close());
    dialog.append(later);
  }
  input.focus();
}

/** Signing out deletes this device's keys: warn first when nothing can bring old messages back. */
async function confirmSignOut(): Promise<void> {
  if (recoveryState === "setup") {
    const setUp = await confirmAction("Save your messages first?",
      "Recovery is not set up. After signing out, this account cannot read its earlier encrypted messages on any new sign-in. Set up a recovery key now — it takes a few seconds.",
      "Set up recovery");
    if (setUp) { recoverySetupOptions(); return; }
    if (!await confirmAction("Sign out without recovery?", "Earlier encrypted messages will not be readable after you sign in again.", "Sign out anyway")) return;
  } else if (recoveryState === "restore") {
    if (!await confirmAction("Sign out?", "This device has not unlocked your key backup. Messages it received are still backed up only if another device backed them up. Make sure you still have your recovery key.", "Sign out")) return;
  }
  await signOut();
}

/** Ends calls and recording, so no microphone or camera stays on. */
function endLiveMedia(): void {
  leaveGroupCall();
  for (const call of [...openCalls()]) call.end();
  closeGroupRing();
  if (activeVoiceRecorder?.state === "recording") activeVoiceRecorder.stop();
  activeVoiceStream?.getTracks().forEach((track) => track.stop());
  activeVoiceRecorder = null;
  activeVoiceStream = null;
}

async function signOut(options: { revoked?: boolean } = {}): Promise<void> {
  opening++;
  stopRingtone();
  leaveGroupCall();
  const old = client;
  const oldSession = currentSession;
  const owner = currentSession?.userId;
  if (old && owner && webPushEnabled(owner)) {
    try { if (options.revoked) await unsubscribeLocalWebPush(owner); else await disableWebPush(old, owner); }
    catch { /* The local push subscription is also removed by disableWebPush. */ }
  }
  if (old && owner && nativePushEnabled(owner) && !options.revoked) {
    try { await disableNativePush(old, owner); }
    catch { /* A failed removal can be retried from Android settings. */ }
  }
  await clearNativeAlerts(options.revoked ? owner : undefined).catch(() => {});
  endLiveMedia();
  client = null;
  currentSession = null;
  temporaryRecoveryKey = null;
  recoveryState = "checking";
  activeRoomId = null;
  draftTextByRoom.clear();
  replyToByRoom.clear();
  editingByRoom.clear();
  searchByRoom.clear();
  clearMediaUrls();
  forgetKept();
  forgetOwnDetails();
  pinnedRoomIds = [];
  starredMessages = [];
  roomWallpapers = {};
  notificationsSeenAt = 0;
  pushFeedbackText = "";
  if (pendingProfileUrl) URL.revokeObjectURL(pendingProfileUrl);
  pendingProfileUrl = null;
  pendingProfilePicture = null;
  displayNameDraft = null;
  ownDisplayName = null;
  lastReadEvents.clear();
  loadingHistory.clear();
  presenceCache.clear();
  viewedOnceIds = [];
  clearPrivateMeta();
  stopNearby();
  openRoomMenu = null;
  unverifiedMembers.clear();
  changedMembers.clear();
  localStorage.removeItem(sessionKey);
  old?.stopClient();
  let revokeFailed = false;
  if (!options.revoked) {
    try { await old?.logout(true); } catch { revokeFailed = true; }
  }
  if (owner) forgetLocalUserData(owner);
  const note = options.revoked ? "This device was signed out, by a password change, another of your devices or an administrator. Sign in again."
    : revokeFailed ? "Signed out on this device. The server could not be reached, so sign this device out from another one if it was lost." : "";
  for (const dialog of document.querySelectorAll("dialog")) dialog.close();
  renderLogin();
  setStatus(note);
  // Wipe this device's encryption keys and cached rooms.
  const prefix = oldSession?.cryptoStorePrefix ?? "matrix-js-sdk";
  localStorage.setItem(wipeKey, JSON.stringify([...pendingWipes(), prefix]));
  const wiped = await Promise.race([
    Promise.resolve(old?.clearStores({ cryptoDatabasePrefix: prefix })).then(() => true, () => false),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000)),
  ]);
  if (wiped) { finishWipe(prefix); return; }
  // Something still holds the key store open; it is erased while the page reloads.
  if (currentSession) return;
  if (note) sessionStorage.setItem(noteKey, note);
  location.reload();
}

const wipeKey = "anomychat-wipe-v1";
const noteKey = "anomychat-signed-out-note";
function pendingWipes(): string[] {
  try { return JSON.parse(localStorage.getItem(wipeKey) || "[]") as string[]; } catch { return []; }
}
function finishWipe(prefix: string): void {
  const left = pendingWipes().filter((item) => item !== prefix);
  if (left.length) localStorage.setItem(wipeKey, JSON.stringify(left)); else localStorage.removeItem(wipeKey);
}
/** Erases key stores that a sign-out could not finish erasing. */
function finishPendingWipes(): void {
  for (const prefix of new Set(pendingWipes())) {
    const removed = [`${prefix}::matrix-sdk-crypto`, `${prefix}::matrix-sdk-crypto-meta`, savedChatsName(prefix)].map((name) => new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = () => resolve();
    }));
    void Promise.all(removed).then(() => finishWipe(prefix));
  }
}

/** Removes per-account keys (viewed-once, expiry, clear times, alert state) for a signed-out user. */
function forgetLocalUserData(userId: string): void {
  const prefix = storageKey("");
  for (let index = localStorage.length - 1; index >= 0; index--) {
    const key = localStorage.key(index);
    // Turning Android alerts off is a choice for this phone, so it stays.
    if (key?.startsWith(prefix) && key.includes(`:${userId}`) && !key.includes("android-push-off")) localStorage.removeItem(key);
  }
}

/** Rooms muted for a set time, and until when. The alert server reads this too. */
function timedMutes(data = client?.getAccountData(mutesAccountData as never)?.getContent<{ rooms?: Record<string, unknown> }>()): Record<string, number> {
  const rooms = data?.rooms ?? {};
  return Object.fromEntries(Object.entries(rooms).filter((item): item is [string, number] => typeof item[1] === "number" && item[1] > Date.now()));
}

async function muteRoom(room: Room, until: number | null): Promise<void> {
  const target = client;
  if (!target) return;
  try {
    const rooms = timedMutes(await newestAccountData(target, mutesAccountData) ?? {});
    const had = room.roomId in rooms;
    delete rooms[room.roomId];
    if (until && until !== Infinity) rooms[room.roomId] = until;
    if (had || room.roomId in rooms) {
      await target.setAccountData(mutesAccountData as never, { rooms } as never);
      void alertPreferencesChanged(target);
    }
    const always = target.getRoomPushRule("global", room.roomId)?.actions.includes(PushRuleActionName.DontNotify) || false;
    if (always !== (until === Infinity)) await target.setRoomMutePushRule("global", room.roomId, until === Infinity);
    if (client === target) { setStatus(!until ? "Room alerts on" : until === Infinity ? "Room alerts muted" : `Muted until ${new Date(until).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}`); renderApp(); }
  } catch (error) { setStatus(`Could not change room alerts: ${errorMessage(error)}`); }
}

function chooseMute(room: Room): void {
  const dialog = recoveryDialog("Mute alerts");
  dialog.append(element("p", "muted", "New messages here stay silent. They still show as unread."));
  const list = element("div", "pick-list");
  const hour = 60 * 60 * 1000;
  for (const [label, time] of [["For 1 hour", hour], ["For 8 hours", 8 * hour], ["For 1 week", 7 * 24 * hour], ["Until I turn it back on", Infinity]] as const) {
    const choice = element("button", "", label);
    choice.type = "button";
    choice.addEventListener("click", () => { dialog.close(); void muteRoom(room, Date.now() + time); });
    list.append(choice);
  }
  dialog.append(list);
}

function roomPushMuted(room: Room): boolean {
  if (timedMutes()[room.roomId]) return true;
  return client?.getRoomPushRule("global", room.roomId)?.actions.includes(PushRuleActionName.DontNotify) || false;
}
type Invite = { room: Room; inviterId: string; at: number };
type Activity = { requests: Invite[]; invites: Invite[]; live: Room[]; missed: CallRecord[]; unread: Unread[]; captures: Capture[]; locked: boolean };
/** Real messages only: not edits, pictures of people, or notes the app sends itself. */
function isChatMessage(room: Room, event: MatrixEvent): boolean {
  const content = event.getOriginalContent();
  const expiry = messageExpiry(event);
  return !blocked(event.getSender()) && event.getTs() > roomClearTime(room.roomId) && !(expiry && expiry <= Date.now()) && event.getRelation()?.rel_type !== "m.replace" && !flag(content, "picture") && !flag(content, "view_once_receipt") && !flag(content, "screenshot");
}

function unreadMessages(room: Room, ownId: string): Unread | null {
  return unreadIn(room, ownId, (event) => isChatMessage(room, event));
}

type ChatLine = { event: MatrixEvent; text: string };
/** A room's messages as single lines, newest first, with edits applied. */
function* chatLines(room: Room): Generator<ChatLine> {
  const events = room.getLiveTimeline().getEvents();
  const edited = new Map<string, MatrixEvent>();
  for (let index = events.length - 1; index >= 0; index--) {
    const event = events[index];
    if (event.getType() !== "m.room.message" || !readable(event)) continue;
    const relation = event.getRelation();
    if (relation?.rel_type === "m.replace" && relation.event_id) { if (event.status !== EventStatus.NOT_SENT && !edited.has(`${relation.event_id} ${event.getSender()}`)) edited.set(`${relation.event_id} ${event.getSender()}`, event); continue; }
    if (!isChatMessage(room, event)) continue;
    const edit = edited.get(`${event.getId()} ${event.getSender()}`);
    const original = event.getOriginalContent();
    const content = edit?.getOriginalContent()["m.new_content"] ?? original;
    const caption = typeof original.filename === "string" && original.filename !== original.body ? `: ${original.body}` : "";
    const text = flag(original, "view_once") === true ? "View once" : original.msgtype === "m.image" ? `Photo${caption}` : original.msgtype === "m.audio" ? "Voice message" : original.msgtype === "m.file" ? `${original.filename ?? original.body ?? "File"}${caption}` : String(content.body ?? "");
    yield { event, text: text.replace(/\s+/g, " ") };
  }
}

function personOrYou(room: Room, userId: string | undefined | null): string {
  return userId === currentSession?.userId ? "You" : senderName(room, userId ?? undefined);
}

/** A small line for what happened to the group: who joined, left, or changed its details. */
function groupLine(room: Room, event: MatrixEvent): string | null {
  const by = personOrYou(room, event.getSender());
  const type = event.getType();
  if (type === "m.room.create") return `${by} created this group`;
  const other = (id: string | undefined) => id === currentSession?.userId ? "you" : senderName(room, id);
  if (type === "m.room.member") return memberLine(by, other(event.getStateKey()), event.getSender() === event.getStateKey(), event.getContent().membership, event.getPrevContent().membership);
  if (type === "m.room.power_levels") {
    const now = event.getContent().users ?? {};
    const before = event.getPrevContent().users;
    if (!before) return null;
    const changed = Object.keys({ ...before, ...now }).filter((id) => id !== event.getSender() && (Number(now[id] ?? 0) >= 50) !== (Number(before[id] ?? 0) >= 50));
    return changed.length ? changed.map((id) => Number(now[id] ?? 0) >= 50 ? `${by} made ${other(id)} an admin` : `${by} removed ${other(id)} as admin`).join(" · ") : null;
  }
  const change = metaChange(event, room);
  return !change ? null : change.name ? `${by} changed the group name to “${change.name}”` : change.topic ? `${by} changed the group description` : `${by} removed the group description`;
}

function lineSender(room: Room, event: MatrixEvent): string {
  return event.getSender() === currentSession?.userId ? "You: " : isGroupRoom(room) ? `${senderName(room, event.getSender())}: ` : "";
}

/** The newest message as one line for the room list. */
function lastMessage(room: Room): { text: string; at: number } | null {
  for (const { event, text } of chatLines(room)) return { text: lineSender(room, event) + text.slice(0, 100), at: event.getTs() };
  return null;
}

function searchText(): string { return roomSearch.trim().toLocaleLowerCase(); }

/** Messages from every chat that contain the text in the search box. Nothing is sent to the server. */
function fillFoundMessages(list: HTMLElement): void {
  const target = client;
  const words = searchText();
  list.replaceChildren();
  if (!target || words.length < 2) return;
  const rooms = target.getRooms().filter((room) => room.getMyMembership() === "join" && room.hasEncryptionStateEvent());
  const found = rooms.flatMap((room) => [...chatLines(room)].filter(({ text }) => text.toLocaleLowerCase().includes(words)).slice(0, 50).map((line) => ({ room, ...line })))
    .sort((a, b) => b.event.getTs() - a.event.getTs()).slice(0, 60);
  list.append(element("h3", "", found.length ? "Messages" : "No messages found yet"));
  for (const { room, event, text } of found) {
    const row = element("button", "found-message");
    row.type = "button";
    const at = Math.max(0, text.toLocaleLowerCase().indexOf(words) - 25);
    const line = element("small");
    line.append(lineSender(room, event), at ? "…" : "", text.slice(at, at + 120));
    row.append(element("strong", "", roomTitle(room, currentSession?.userId)), element("time", "", shortTime(event.getTs())), line);
    row.addEventListener("click", () => openMessage(room.roomId, event.getId()!));
    list.append(row);
  }
  const older = rooms.filter((room) => !roomClearTime(room.roomId) && room.getLiveTimeline().getPaginationToken(sdk.EventTimeline.BACKWARDS));
  if (!older.length) return;
  const more = element("button", "older-messages", searchingOlder ? "Searching…" : "Search older messages");
  more.type = "button";
  more.disabled = searchingOlder;
  more.addEventListener("click", async () => {
    searchingOlder = true;
    more.disabled = true;
    let failed = "";
    for (const [index, room] of older.entries()) {
      if (client !== target) break;
      more.textContent = `Searching chat ${index + 1} of ${older.length}…`;
      if (loadingHistory.has(room.roomId)) continue;
      loadingHistory.add(room.roomId);
      try { await target.scrollback(room, 100); await room.decryptAllEvents(); }
      catch (error) { failed = errorMessage(error); break; }
      finally { loadingHistory.delete(room.roomId); }
    }
    searchingOlder = false;
    if (failed) setStatus(`Could not load older messages: ${failed}`);
    const now = root?.querySelector<HTMLElement>(".found-messages");
    if (now) fillFoundMessages(now);
  });
  list.append(more);
}

function openMessage(roomId: string, eventId: string): void {
  searchByRoom.delete(roomId);
  openRoomFromList(roomId);
  const bubble = root?.querySelector<HTMLElement>(`.message[data-event-id="${CSS.escape(eventId)}"]`);
  bubble?.scrollIntoView({ block: "center" });
  bubble?.classList.add("found");
}

function shortTime(at: number): string {
  const day = dayName(at);
  return day === "Today" ? new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : day === "Yesterday" ? day : new Date(at).toLocaleDateString([], { day: "numeric", month: "short" });
}

/** Sends a copy to another room. Attachments keep their encrypted file. */
function forwardMessage(message: Record<string, unknown>): void {
  const target = client;
  if (!target) return;
  const dialog = recoveryDialog("Forward to");
  const list = element("div", "pick-list");
  const feedback = element("p", "status");
  for (const room of target.getRooms().filter((item) => item.getMyMembership() === "join" && item.hasEncryptionStateEvent() && item.maySendMessage()).sort((a, b) => b.getLastActiveTimestamp() - a.getLastActiveTimestamp())) {
    const choice = element("button", "", roomTitle(room, currentSession?.userId));
    choice.type = "button";
    choice.addEventListener("click", async () => {
      for (const button of list.querySelectorAll("button")) button.disabled = true;
      const { msgtype, body, filename, file, info } = message;
      const ttl = disappearingDuration(room.roomId);
      try {
        await requireKnownIdentities(target, room);
        await target.sendMessage(room.roomId, { msgtype, body, ...(file ? { filename, file, info } : {}), ...(ttl ? { [customKey("expires_in_ms")]: ttl } : {}) } as unknown as RoomMessageEventContent);
        dialog.close();
        setStatus(`Forwarded to ${roomTitle(room, currentSession?.userId)}`);
      } catch (error) { feedback.textContent = `Could not forward: ${errorMessage(error)}`; for (const button of list.querySelectorAll("button")) button.disabled = false; }
    });
    list.append(choice);
  }
  dialog.append(list, feedback);
}

/** Opens the chat with one person, or starts it. */
function newChat(): void {
  const target = client;
  const session = currentSession;
  if (!target || !session) return;
  const dialog = recoveryDialog("New chat");
  const form = element("form", "recovery-form");
  const name = element("input");
  name.placeholder = "Name, username or invite link";
  name.ariaLabel = "Name, username or invite link";
  name.autocapitalize = "off";
  const list = element("div", "pick-list");
  const feedback = element("p", "status");
  const start = element("button", "primary", "Start chat");
  start.type = "submit";
  const open = async (value: string) => {
    const link = readJoinLink(value);
    if (link) { dialog.close(); askToJoin(link); return; }
    start.disabled = true;
    try {
      const userId = matrixUserId(value, session.userId);
      if (userId === session.userId) throw new Error("Enter someone else's username.");
      const existing = target.getRooms().find((room) => room.getMyMembership() === "join" && room.hasEncryptionStateEvent() && !isCallRoom(room) && !isGroupRoom(room) && room.getJoinedMemberCount() + room.getInvitedMemberCount() === 2 && ["join", "invite"].includes(room.getMember(userId)?.membership ?? ""));
      if (!existing) feedback.textContent = "Starting an encrypted chat…";
      const known = existing ? true : await accountKnown(target, userId);
      const roomId = existing?.roomId ?? (await createEncryptedRoom(target, [userId])).room_id;
      if (!existing) await waitForEncryptedRoom(target, roomId);
      if (client !== target) return;
      dialog.close();
      openRoomFromList(roomId);
      if (!existing) setStatus(known ? "Chat started. They see it as an invitation." : unknownInvite);
    } catch (error) { feedback.textContent = errorMessage(error); start.disabled = false; }
  };
  const contacts = callContacts();
  const show = () => list.replaceChildren(...contacts.filter((person) => `${person.name} ${person.userId}`.toLocaleLowerCase().includes(name.value.trim().toLocaleLowerCase())).slice(0, 50).map((person) => {
    const choice = element("button");
    choice.type = "button";
    choice.append(element("strong", "", person.name), element("small", "", person.userId));
    choice.addEventListener("click", () => void open(person.userId));
    return choice;
  }));
  name.addEventListener("input", show);
  show();
  form.append(name, list, feedback, start);
  form.addEventListener("submit", (event) => { event.preventDefault(); if (name.value.trim()) void open(name.value); });
  dialog.append(form);
  name.focus();
}

function currentActivity(): Activity {
  const result: Activity = { requests: [], invites: [], live: [], missed: [], unread: [], captures: [], locked: false };
  const target = client;
  const ownId = currentSession?.userId;
  if (!target || !ownId) return result;
  const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  for (const room of target.getRooms()) {
    if (room.getMyMembership() === "invite") {
      if (blocked(invitedBy(room))) continue;
      const invite = room.currentState.getStateEvents("m.room.member", ownId);
      // Invitations arrive without a time, so the moment this device first saw it is kept.
      const seenKey = accountRoomKey("invited", room.roomId);
      const at = invite?.getTs() || Number(localStorage.getItem(seenKey)) || Date.now();
      if (!localStorage.getItem(seenKey)) localStorage.setItem(seenKey, String(at));
      result.invites.push({ room, inviterId: invite?.getSender() || "", at });
    }
    if (room.getMyMembership() !== "join") continue;
    if (room.canInvite(ownId)) for (const member of room.getMembersWithMembership("knock")) {
      if (!blocked(member.userId)) result.requests.push({ room, inviterId: member.userId, at: member.events.member?.getTs() ?? 0 });
    }
    const cleared = roomClearTime(room.roomId);
    if (usesGroupCalls(room) && room.hasEncryptionStateEvent() && groupCallPeople(target, room.roomId).length) result.live.push(room);
    result.missed.push(...roomCalls(room, weekAgo).filter((call) => call.result === "missed" && !blocked(call.personId)));
    const muted = roomPushMuted(room);
    const unread = unreadMessages(room, ownId);
    if (unread && (!muted || unread.mentions)) result.unread.push(unread);
    for (const event of room.getLiveTimeline().getEvents()) {
      if (event.getTs() <= Math.max(cleared, weekAgo)) continue;
      if (event.isDecryptionFailure()) result.locked ||= recoveryState === "restore";
      else if (event.isEncrypted() && !blocked(event.getSender()) && event.getSender() !== ownId && flag(event.getOriginalContent(), "screenshot") === true) result.captures.push({ room, senderId: event.getSender() || "", at: event.getTs(), kind: flag(event.getOriginalContent(), "capture_kind") });
    }
  }
  for (const list of [result.requests, result.invites, result.missed, result.unread, result.captures] as { at: number }[][]) list.sort((a, b) => b.at - a.at);
  return result;
}

/** Things to act on always count; the rest only until the Alerts tab is opened. */
function activityCount(activity: Activity): number {
  const isNew = (item: { at: number }) => item.at > notificationsSeenAt;
  return activity.requests.length + activity.invites.length + activity.live.length + activity.missed.filter(isNew).length + activity.unread.filter(isNew).length + activity.captures.filter(isNew).length;
}

/** A theme tried in Settings but not saved ends when Settings closes. */
function dropThemePreview(): void {
  const saved = localStorage.getItem(themeKey) || "system";
  if (activeSection !== "settings" || themePreference === saved) return;
  themePreference = saved;
  applyTheme();
}

function openRoomFromList(roomId: string): void {
  dropThemePreview();
  activeSection = "chats";
  activeRoomId = roomId;
  markRoomRead(roomId);
  renderApp();
  void refreshRoomPresence(roomId);
  void refreshRoomTrust(roomId);
  askCaptureState();
}

type RowAction = { label: string; run: () => void; quiet?: boolean };
function activityRow(sign: IconName | number, title: string, detail: string, at: number, open: (() => void) | null, actions: RowAction[] = [], tone = ""): HTMLElement {
  const row = element("div", `activity-row${tone ? ` ${tone}` : ""}`);
  const main = element(open ? "button" : "div", "activity-main");
  if (open && main instanceof HTMLButtonElement) { main.type = "button"; main.addEventListener("click", open); }
  const text = element("span", "activity-text");
  text.append(element("strong", "", title), element("span", "", detail));
  const badge = element("span", "activity-icon", typeof sign === "number" ? String(sign) : "");
  if (typeof sign === "string") badge.append(icon(sign));
  main.append(badge, text);
  if (at) {
    const time = element("time", "", timeAgo(at));
    time.title = new Date(at).toLocaleString();
    main.append(time);
  }
  row.append(main);
  if (actions.length) {
    const buttons = element("div", "activity-actions");
    for (const { label, run, quiet } of actions) {
      const button = element("button", quiet ? "text-button" : "primary", label);
      button.type = "button";
      button.addEventListener("click", () => { button.disabled = true; run(); });
      buttons.append(button);
    }
    row.append(buttons);
  }
  return row;
}

function callBack(call: CallRecord): RowAction[] {
  const members = call.room.getJoinedMemberCount();
  return call.room.getMyMembership() === "join" && members > 1 && members <= maxGroupCallSize ? [{ label: call.people ? "Call group" : call.outgoing ? "Call again" : "Call back", run: () => { openRoomFromList(call.room.roomId); void callRoom(call.room, call.video); } }] : [];
}

function liveCallRows(activity: Activity): HTMLElement[] {
  return activity.live.map((room) => activityRow("phone", `Group call in ${roomTitle(room, currentSession?.userId)}`, groupCallPeople(client!, room.roomId).map((id) => senderName(room, id)).join(", "), 0, () => openRoomFromList(room.roomId),
    openCalls().length ? [] : [{ label: "Join", run: () => { openRoomFromList(room.roomId); showGroupRing(room, false); } }], "live"));
}

/** A page's title bar. It stays while the page below it scrolls. */
function sectionHead(title: string, ...more: HTMLElement[]): HTMLElement {
  const head = element("header", "section-head");
  const row = element("div", "section-title");
  row.append(element("h1", "", title));
  head.append(row, ...more);
  return head;
}

const openCards = new Set(["account"]);
/** Shows only a settings card's title until it is tapped. */
function foldCard(name: string, card: HTMLElement): HTMLElement {
  const fold = element("details", card.className) as HTMLDetailsElement;
  const title = element("summary");
  title.append(card.firstElementChild!, icon("caret-down"));
  const body = element("div", "settings-body");
  body.append(...card.children);
  fold.append(title, body);
  fold.open = openCards.has(name);
  fold.addEventListener("toggle", () => { if (!fold.isConnected) return; if (fold.open) openCards.add(name); else openCards.delete(name); });
  return fold;
}

function activityPanel(activity: Activity): HTMLElement[] {
  const panel = element("div", "section-panel activity-panel");
  const ownId = currentSession!.userId;
  const head = sectionHead("Alerts");
  const place = (room: Room, personName = "") => { const title = roomTitle(room, ownId); return title === personName ? "" : ` · ${title}`; };
  const section = (title: string, rows: HTMLElement[]) => { if (rows.length) panel.append(element("h2", "", title), ...rows); };
  section("Happening now", liveCallRows(activity));
  section("Asking to join", activity.requests.map(({ room, inviterId, at }) => activityRow("user-plus", `${inviterId} wants to join ${roomTitle(room, ownId)}`, "They opened the invite link. Approve only people you know", at, null, [
    { label: "Approve", run: () => void client!.invite(room.roomId, inviterId).then(() => { setStatus(`${inviterId} is approved and joins when their app is open`); renderApp(); }, (error) => { setStatus(`Could not approve: ${errorMessage(error)}`); renderApp(); }) },
    { label: "Decline", quiet: true, run: () => void client!.kick(room.roomId, inviterId).then(() => { setStatus("Request declined"); renderApp(); }, (error) => { setStatus(`Could not decline: ${errorMessage(error)}`); renderApp(); }) },
  ])));
  section("Invitations", activity.invites.map(({ room, inviterId, at }) => {
    const known = client!.getRooms().some((item) => item.getMyMembership() === "join" && item.getMember(inviterId)?.membership === "join");
    const name = senderName(room, inviterId);
    const who = name === inviterId || name.includes(inviterId) ? inviterId : `${name} (${inviterId})`;
    // Room names are encrypted, so an invitation usually cannot show one yet.
    const roomName = room.currentState.getStateEvents("m.room.name", "")?.getContent().name;
    return activityRow("envelope-simple", `${name} invited you to ${typeof roomName === "string" && roomName ? roomName : "a private room"}`, `${who} · ${known ? "Check with them if you did not expect this" : "You share no other room, so check it is really them"}`, at, null, [
      { label: "Join", run: () => void client!.joinRoom(room.roomId).then(() => openRoomFromList(room.roomId), (error) => { setStatus(`Could not join: ${errorMessage(error)}`); renderApp(); }) },
      { label: "Decline", quiet: true, run: () => void client!.leave(room.roomId).then(() => client!.forget(room.roomId)).then(() => { setStatus("Invitation declined"); renderApp(); }, (error) => { setStatus(`Could not decline: ${errorMessage(error)}`); renderApp(); }) },
    ]);
  }));
  section("Missed calls", activity.missed.slice(0, 15).map((call) => {
    const name = senderName(call.room, call.personId);
    return activityRow("phone-x", name, `Missed ${call.people ? "group" : call.video ? "video" : "voice"} call${place(call.room, name)}`, call.at, () => openRoomFromList(call.room.roomId), callBack(call), "missed");
  }));
  section("Unread", activity.unread.map(({ room, count, mentions, senders, at }) => {
    const names = senders.map((id) => senderName(room, id));
    const from = names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(" and ");
    return activityRow(mentions ? "at" : Math.min(count, 99), roomTitle(room, ownId), `${mentions ? "You were mentioned · " : ""}${count} new ${count === 1 ? "message" : "messages"} from ${from}`, at, () => openRoomFromList(room.roomId));
  }));
  section("Screen captures", activity.captures.slice(0, 10).map(({ room, senderId, at, kind }) => activityRow("camera", senderName(room, senderId), `${captureText(captureKind(kind))}${place(room)}`, at, () => openRoomFromList(room.roomId))));
  if (activity.unread.length) {
    const read = element("button", "text-button", "Mark all read");
    read.type = "button";
    read.addEventListener("click", () => { read.disabled = true; for (const { room } of activity.unread) markRoomRead(room.roomId); setStatus("Everything is marked as read"); });
    head.firstElementChild!.append(read);
  }
  if (activity.locked) panel.append(element("p", "setting-feedback", "Some older activity needs your recovery key before this device can show it."));
  if (!panel.querySelector(".activity-row")) panel.append(element("p", "empty-list", "You're all caught up. Invitations, missed calls and unread rooms show here."));
  return [head, panel];
}

let onlyMissedCalls = false;

const callRoomType = "org.anomychat.call";
/** Rooms made for a call with people picked from several rooms. */
function isCallRoom(room: Room): boolean {
  return room.getType() === callRoomType;
}
function usesGroupCalls(room: Room): boolean {
  return room.getJoinedMemberCount() > 2 || isCallRoom(room);
}
async function callRoom(room: Room, video: boolean): Promise<void> {
  await (usesGroupCalls(room) ? enterGroupCall(room, video) : startCall(room.roomId, video));
}

/** Everyone this account shares an encrypted room with. An invitation rings only for people from a small shared room. */
function callContacts(): { userId: string; name: string; rings: boolean }[] {
  const people = new Map<string, { name: string; rings: boolean }>();
  for (const room of client?.getRooms() ?? []) {
    if (room.getMyMembership() !== "join" || !room.hasEncryptionStateEvent()) continue;
    for (const member of room.getJoinedMembers()) if (member.userId !== currentSession?.userId && !blocked(member.userId)) people.set(member.userId, { name: senderName(room, member.userId), rings: isSmallRoom(room) || people.get(member.userId)?.rings === true });
  }
  return [...people].map(([userId, person]) => ({ userId, ...person })).sort((a, b) => a.name.localeCompare(b.name));
}

/** Calls the picked people together, in the room they already share or a new one. */
async function callPeople(userIds: string[], video: boolean): Promise<void> {
  const target = client;
  const ownId = currentSession?.userId;
  if (!target || !ownId || !userIds.length) return;
  if (openCalls().length) { setStatus("Finish the current call first."); return; }
  const wanted = [ownId, ...userIds].sort().join(" ");
  const membersOf = (room: Room) => [...room.getJoinedMembers(), ...room.getMembersWithMembership("invite")].map((member) => member.userId).sort().join(" ");
  const shared = target.getRooms().filter((room) => room.getMyMembership() === "join" && room.hasEncryptionStateEvent() && membersOf(room) === wanted)
    .sort((a, b) => b.getLastActiveTimestamp() - a.getLastActiveTimestamp())[0];
  try {
    let room: Room | null = shared ?? null;
    if (!room) {
      setStatus("Setting up the encrypted call…");
      const { room_id: roomId } = await createEncryptedRoom(target, userIds, callRoomType);
      room = await waitForEncryptedRoom(target, roomId);
      const contacts = callContacts();
      const names = userIds.map((id) => contacts.find((person) => person.userId === id)?.name ?? id);
      await sendRoomMeta(target, room, { name: [target.getUserId() === ownId ? privatePersonName(ownId) || ownId.slice(1).split(":")[0] : "", ...names].filter(Boolean).join(", ").slice(0, 120) }).catch(() => {});
    }
    if (client !== target) return;
    openRoomFromList(room.roomId);
    await callRoom(room, video);
  } catch (error) { setStatus(`Call failed: ${errorMessage(error)}`); }
}

/** Someone started a call and invited this account to it; joining the room is part of answering. */
function showCallInvite(room: Room, wanted = false): void {
  const target = client;
  const ownId = currentSession?.userId;
  const inviterId = ownId && room.currentState.getStateEvents("m.room.member", ownId)?.getSender();
  if (!target || !inviterId || blocked(inviterId) || groupRing || openCalls().length) return;
  // Only people from a small shared room can make this ring; others show as a normal invitation.
  if (!callContacts().some((person) => person.userId === inviterId && person.rings) || (!wanted && !mayRing(room.roomId))) return;
  const dialog = recoveryDialog(`${senderName(room, inviterId)} is calling`, false, true);
  dialog.classList.add("group-ring");
  const feedback = element("p", "", `Group call · started by ${inviterId}`);
  dialog.append(feedback);
  const actions = element("div", "group-ring-actions");
  const timeout = setTimeout(() => dialog.close(), 45_000);
  let dismissed = false;
  for (const [label, video] of [["Join with voice", false], ["Join with video", true]] as const) {
    const join = element("button", "primary", label);
    join.type = "button";
    join.addEventListener("click", async () => {
      joining = true;
      clearTimeout(timeout);
      stopRingtone();
      stopNativeRinging();
      for (const button of actions.querySelectorAll("button")) button.disabled = true;
      feedback.textContent = "Joining…";
      try {
        await target.joinRoom(room.roomId);
        const joined = await waitForEncryptedRoom(target, room.roomId);
        for (const end = Date.now() + 10_000; Date.now() < end && !dismissed && !groupCallPeople(target, room.roomId).length;) await new Promise((resolve) => setTimeout(resolve, 250));
        if (dismissed || client !== target) return;
        dialog.close();
        openRoomFromList(room.roomId);
        if (groupCallPeople(target, room.roomId).length) await enterGroupCall(joined, video);
        else setStatus("The group call ended.");
      } catch (error) { dialog.close(); setStatus(`Could not join: ${errorMessage(error)}`); }
    });
    actions.append(join);
  }
  const later = element("button", "text-button", "Not now");
  later.type = "button";
  later.addEventListener("click", () => { dialog.close(); stopNativeRinging(); });
  dialog.append(actions, later);
  let joining = false;
  const ring = async () => { if (!joining && await ringsHere() && dialog.open && !joining && ringtoneEnabled()) void startRingtone(); };
  document.addEventListener("visibilitychange", ring);
  dialog.addEventListener("close", () => { dismissed = true; clearTimeout(timeout); document.removeEventListener("visibilitychange", ring); stopRingtone(); groupRing = null; updateCallOnly(joining ? 5000 : 0); });
  groupRing = { roomId: room.roomId, refresh: () => {}, close: () => dialog.close() };
  ring();
  updateCallOnly();
}

function roomCalls(room: Room, since = 0): CallRecord[] {
  const ownId = currentSession!.userId;
  const from = Math.max(since, roomClearTime(room.roomId));
  return [...callLog(room, ownId, from), ...groupCallLog(room, ownId, from)].filter((call) => !blocked(call.personId)).sort((a, b) => b.at - a.at);
}

function callSign(call: CallRecord): IconName {
  return call.outgoing ? "phone-outgoing" : call.result === "missed" ? "phone-x" : "phone-incoming";
}

function callSummary(call: CallRecord): string {
  const kind = call.people ? "Group" : call.video ? "Video" : "Voice";
  if (call.result === "failed") return `${kind} · Could not connect`;
  if (call.result === "answered") return `${kind} · ${call.length === undefined ? "Answered" : callTime(call.length)}`;
  return `${kind} · ${call.result === "missed" ? "Missed" : call.result === "declined" ? "Declined" : call.result === "no-answer" ? "No answer" : call.people ? "In progress" : "Ringing"}`;
}

/** One line in the chat for a whole call, with a button to call again. */
function callEntry(call: CallRecord): HTMLElement {
  const entry = element("div", `call-entry${call.result === "missed" ? " missed" : ""}`);
  const time = new Date(call.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const text = element("span", "", `${callSummary(call)}${call.outgoing ? "" : ` · ${senderName(call.room, call.personId)}`} · ${time}`);
  if (call.people) text.title = `Joined: ${call.people.map((id) => senderName(call.room, id)).join(", ")}`;
  withIcon(text, callSign(call));
  entry.append(text);
  if (call.result === "ringing" || openCalls().length) return entry;
  for (const { label, run } of callBack(call)) {
    const again = element("button", "call-again", label);
    again.type = "button";
    again.addEventListener("click", () => { again.disabled = true; run(); });
    entry.append(again);
  }
  return entry;
}

/** Voice and video buttons, for a person or a small group. */
function callButtons(room: Room): HTMLElement {
  const buttons = element("div", "activity-actions");
  const members = room.getJoinedMemberCount();
  if (room.getMyMembership() !== "join" || !room.hasEncryptionStateEvent() || members < 2 || members > maxGroupCallSize) return buttons;
  for (const [label, video] of [["Voice call", false], ["Video call", true]] as const) {
    const button = element("button", "call-icon-button");
    button.append(icon(video ? "video-camera" : "phone"));
    button.type = "button";
    button.ariaLabel = button.title = label;
    button.addEventListener("click", () => {
      for (const dialog of document.querySelectorAll<HTMLDialogElement>("dialog.calls-dialog")) dialog.close();
      openRoomFromList(room.roomId);
      void callRoom(room, video);
    });
    buttons.append(button);
  }
  return buttons;
}

function callName(room: Room, call?: CallRecord): string {
  const ownId = currentSession!.userId;
  const other = room.getJoinedMemberCount() === 2 ? room.getJoinedMembers().find((member) => member.userId !== ownId)?.userId : undefined;
  if (call?.people) return roomTitle(room, ownId);
  const person = call?.personId || other;
  return person ? senderName(room, person) : roomTitle(room, ownId);
}

/** Every call with this person or group, with times, lengths and who joined. */
function showCallDetails(room: Room, name: string): void {
  const dialog = recoveryDialog(name);
  dialog.classList.add("calls-dialog");
  const calls = roomCalls(room);
  const answered = calls.filter((call) => call.result === "answered");
  const total = answered.reduce((sum, call) => sum + (call.length ?? 0), 0);
  const title = roomTitle(room, currentSession?.userId);
  dialog.append(element("p", "muted", [title === name ? "" : title, `${calls.length} ${calls.length === 1 ? "call" : "calls"}`, `${calls.filter((call) => call.result === "missed").length} missed`, total ? `${callTime(total)} talked` : ""].filter(Boolean).join(" · ")));
  const list = element("div", "call-details");
  for (const call of calls.slice(0, 50)) {
    const row = element("div", `call-detail${call.result === "missed" ? " missed" : ""}`);
    const when = new Date(call.at).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
    row.append(withIcon(element("strong", "", `${call.outgoing ? "Outgoing" : "Incoming"} · ${callSummary(call)}`), callSign(call)), element("time", "", when));
    if (call.people) row.append(element("span", "", `Started by ${senderName(room, call.personId)} · Joined: ${call.people.map((id) => senderName(room, id)).join(", ")}`));
    list.append(row);
  }
  const chat = element("button", "text-button", "Open chat");
  chat.type = "button";
  chat.addEventListener("click", () => { dialog.close(); openRoomFromList(room.roomId); });
  const actions = callButtons(room);
  actions.prepend(chat);
  dialog.append(list, actions);
}

function showNewCall(): void {
  const dialog = recoveryDialog("New call");
  dialog.classList.add("calls-dialog");
  const contacts = callContacts();
  if (!contacts.length) { dialog.append(element("p", "", "Create a room and invite someone first. Then you can call them here.")); return; }
  const most = maxGroupCallSize - 1;
  const picked = new Set<string>();
  const hint = element("p", "muted");
  const search = element("input", "call-search");
  search.type = "search";
  search.placeholder = "Search people";
  search.ariaLabel = "Search people";
  search.hidden = contacts.length < 8;
  const list = element("div", "call-people");
  const actions = element("div", "activity-actions");
  const start = (["Voice call", "Video call"] as const).map((label, index) => {
    const button = element("button", "primary", label);
    button.type = "button";
    button.addEventListener("click", () => { dialog.close(); void callPeople([...picked], index === 1); });
    return button;
  });
  const update = () => {
    hint.textContent = !picked.size ? `Pick one person, or up to ${most} from any of your rooms.` : picked.size === 1 ? "1 person picked" : `${picked.size} people picked`;
    for (const button of start) button.disabled = !picked.size;
    for (const box of list.querySelectorAll<HTMLInputElement>("input")) box.disabled = !box.checked && picked.size >= most;
  };
  for (const { userId, name, rings } of contacts) {
    const row = element("label", "call-person");
    const box = element("input");
    box.type = "checkbox";
    box.addEventListener("change", () => { if (box.checked) picked.add(userId); else picked.delete(userId); update(); });
    const text = element("span", "activity-text");
    text.append(element("strong", "", name), element("span", "", rings ? presenceLabel(userId) : "Gets an invitation without ringing in a new call"));
    row.append(box, text);
    row.dataset.search = `${name} ${userId}`.toLocaleLowerCase();
    list.append(row);
  }
  search.addEventListener("input", () => { for (const row of list.children) (row as HTMLElement).hidden = !(row as HTMLElement).dataset.search!.includes(search.value.trim().toLocaleLowerCase()); });
  actions.append(...start);
  dialog.append(hint, search, list, actions);
  update();
}

function callsPanel(activity: Activity): HTMLElement[] {
  const panel = element("div", "section-panel activity-panel");
  const create = element("button", "primary", "New call");
  create.type = "button";
  create.addEventListener("click", showNewCall);
  const calls = client!.getRooms().filter((room) => room.getMyMembership() === "join").flatMap((room) => roomCalls(room)).sort((a, b) => b.at - a.at).slice(0, 200);
  const missed = calls.filter((call) => call.result === "missed").length;
  const filter = element("div", "call-filter");
  for (const [label, value] of [["All", false], [`Missed${missed ? ` (${missed})` : ""}`, true]] as const) {
    const button = element("button", onlyMissedCalls === value ? "selected" : "", label);
    button.type = "button";
    button.ariaPressed = String(onlyMissedCalls === value);
    button.addEventListener("click", () => { onlyMissedCalls = value; renderApp(); });
    filter.append(button);
  }
  const head = sectionHead("Calls", filter);
  head.firstElementChild!.append(create);
  panel.append(...liveCallRows(activity));
  let day = "";
  for (const group of groupCalls(onlyMissedCalls ? calls.filter((call) => call.result === "missed") : calls)) {
    const call = group[0];
    if (dayName(call.at) !== day) { day = dayName(call.at); panel.append(element("h2", "", day)); }
    const name = callName(call.room, call);
    const title = roomTitle(call.room, currentSession?.userId);
    const detail = [callSummary(call), call.people ? `${call.people.length} joined` : title === name ? "" : title].filter(Boolean).join(" · ");
    const row = activityRow(callSign(call), group.length > 1 ? `${name} (${group.length})` : name, detail, 0, () => showCallDetails(call.room, call.people ? name : callName(call.room)), [], call.result === "missed" ? "missed" : "");
    const time = element("time", "", new Date(call.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }));
    time.title = new Date(call.at).toLocaleString();
    row.querySelector(".activity-main")!.append(time);
    row.append(callButtons(call.room));
    panel.append(row);
  }
  if (!day) panel.append(element("p", "empty-list", onlyMissedCalls ? "No missed calls." : "No calls yet. Tap New call to start one."));
  return [head, panel];
}

function renderApp(): void {
  if (!client || !currentSession) return;
  sdkRenderPending = false;
  const previousTimeline = root!.querySelector<HTMLElement>(".timeline");
  const previousRoomId = previousTimeline?.dataset.roomId;
  const previousMessages = Array.from(previousTimeline?.querySelectorAll<HTMLElement>(".message[data-event-id]") || []);
  const previousMessageIds = new Set(previousMessages.map((item) => item.dataset.eventId));
  const previousLatestMessageTs = Math.max(0, ...previousMessages.map((item) => Number(item.dataset.eventTs) || 0));
  const previousDistanceFromBottom = previousTimeline ? previousTimeline.scrollHeight - previousTimeline.scrollTop - previousTimeline.clientHeight : 0;
  const wasComposing = document.activeElement?.getAttribute("aria-label") === "Message";
  // While typing, keep the live composer and update everything around it.
  const liveComposer = wasComposing ? root!.querySelector<HTMLFormElement>(".composer") : null;
  const keepComposer = Boolean(liveComposer && activeSection === "chats" && liveComposer.dataset.roomId === activeRoomId);
  const scrolled = [".section-panel", ".room-list", ".found-messages"].map((part) => [part, root!.querySelector(part)?.scrollTop ?? 0] as const);
  const sameSection = Boolean(root!.querySelector(`.app-shell.section-${activeSection}`));
  if (!keepComposer) root!.replaceChildren();
  const app = element("main", `app-shell section-${activeSection}${activeRoomId && activeSection === "chats" ? " has-room" : ""}`);
  const nav = element("nav", "app-nav");
  nav.ariaLabel = "Main navigation";
  const activity = currentActivity();
  if (activeSection === "notifications" && !document.hidden) {
    notificationsSeenAt = Date.now();
    localStorage.setItem(notificationsSeenKey(currentSession.userId), String(notificationsSeenAt));
  }
  const unseen = activityCount(activity);
  for (const [section, sign, label] of [["chats", "chat-circle-dots", "Rooms"], ["notifications", "bell", "Alerts"], ["calls", "phone", "Calls"], ["settings", "gear-six", "Settings"]] as const) {
    const button = element("button", `nav-item${activeSection === section ? " active" : ""}`);
    button.type = "button";
    button.ariaLabel = label;
    if (activeSection === section) button.setAttribute("aria-current", "page");
    const navIcon = element("span", "nav-icon");
    navIcon.append(icon(activeSection === section ? `${sign}-fill` : sign));
    button.append(navIcon, element("span", "nav-label", label));
    if (section === "notifications" && unseen) button.append(element("span", "nav-badge", String(Math.min(unseen, 99))));
    button.addEventListener("click", () => {
      if (section !== "settings") dropThemePreview();
      activeSection = section;
      if (section === "notifications") {
        notificationsSeenAt = Date.now();
        localStorage.setItem(notificationsSeenKey(currentSession!.userId), String(notificationsSeenAt));
      }
      if (section !== "chats") activeRoomId = null;
      renderApp();
    });
    nav.append(button);
  }
  const sidebar = element("aside", "sidebar");
  const brand = element("div", "brand");
  brand.append(ownAvatar(currentSession.userId));
  brand.title = "Your profile picture";
  const user = element("div", "account-identity");
  const displayName = privatePersonName(currentSession.userId) || ownDisplayName || client.getUser(currentSession.userId)?.displayName || currentSession.userId.split(":")[0].replace(/^@/, "");
  const username = element("button", "account-username", currentSession.userId);
  username.type = "button";
  username.title = "Copy username to invite someone";
  username.ariaLabel = `Copy your username ${currentSession.userId}`;
  username.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(currentSession!.userId); setStatus("Username copied for sharing"); }
    catch { setStatus("Could not copy username. Select it from Settings instead."); }
  });
  user.append(element("strong", "account-display-name", displayName), username);
  const topBar = element("div", "sidebar-top");
  topBar.append(brand, user);
  const logout = element("button", "text-button", "Sign out");
  logout.type = "button";
  logout.addEventListener("click", () => void confirmSignOut());
  const recovery = element("button", "recovery-button", recoveryState === "setup" ? "Set up recovery key" : recoveryState === "restore" ? "Restore messages and profile photo" : recoveryState === "ready" ? "Key backup enabled" : "Checking key backup…");
  recovery.type = "button";
  recovery.disabled = recoveryState === "checking" || recoveryState === "ready";
  if (recoveryState === "setup") recovery.addEventListener("click", () => recoverySetupOptions());
  if (recoveryState === "restore") recovery.addEventListener("click", () => requestRecoveryKey());
  const lostKey = element("button", "recovery-button", recoveryState === "ready" ? "Make a new recovery key" : "Lost your recovery key?");
  lostKey.type = "button";
  lostKey.hidden = recoveryState !== "ready" && recoveryState !== "restore";
  lostKey.addEventListener("click", () => void lostRecoveryKey());
  const alerts = element("button", "recovery-button", "Alerts while app is open: off");
  alerts.type = "button";
  if ("Notification" in window) {
    const enabled = Notification.permission === "granted" && localStorage.getItem(notificationsKey) === "on";
    alerts.textContent = Notification.permission === "denied" ? "Browser alerts blocked" : enabled ? "Alerts while app is open: on" : "Enable alerts while app is open";
    alerts.disabled = Notification.permission === "denied";
    alerts.addEventListener("click", async () => {
      if (enabled) localStorage.removeItem(notificationsKey);
      else if (await Notification.requestPermission() === "granted") localStorage.setItem(notificationsKey, "on");
      renderApp();
    });
  } else alerts.disabled = true;
  const shareTyping = localStorage.getItem(typingShareKey) !== "off";
  const appLock = element("button", "recovery-button", "Lock app: checking…");
  appLock.type = "button";
  appLock.hidden = !onAndroid;
  if (onAndroid) {
    const showLock = (state: { on: boolean; available: boolean }) => {
      appLock.textContent = !state.available ? "Lock app: set a screen lock on this phone first" : state.on ? "Lock app with fingerprint or PIN: on" : "Lock app with fingerprint or PIN: off";
      appLock.disabled = !state.available;
      appLock.onclick = () => void setLock(!state.on).then(showLock, (error) => setStatus(errorMessage(error)));
    };
    void lockState().then(showLock, () => { appLock.hidden = true; });
  }
  const typingToggle = element("button", "recovery-button", shareTyping ? "Show when I'm typing: on" : "Show when I'm typing: off");
  typingToggle.type = "button";
  typingToggle.title = "Typing status passes through the server unencrypted";
  typingToggle.addEventListener("click", () => {
    if (shareTyping) localStorage.setItem(typingShareKey, "off"); else localStorage.removeItem(typingShareKey);
    renderApp();
  });
  const pushAvailable = nativePushAvailable() || webPushAvailable();
  const pushEnabled = nativePushAvailable() ? nativePushEnabled(currentSession.userId) : webPushEnabled(currentSession.userId);
  const backgroundPush = element("button", "recovery-button", pushEnabled ? "Disable background push" : "Enable background push");
  backgroundPush.type = "button";
  backgroundPush.addEventListener("click", async () => {
    const target = client;
    const owner = currentSession?.userId;
    if (!target || !owner) return;
    backgroundPush.disabled = true;
    try {
      if (!pushAvailable) throw new Error("Alerts are unavailable in this app session. Open the installed Android app or an HTTPS browser that supports push.");
      if (nativePushAvailable()) {
        if (nativePushEnabled(owner)) { await disableNativePush(target, owner); setNativePushOptOut(owner, true); pushFeedbackText = "Background push disabled on this device."; }
        else { await enableNativePush(target, owner, brandName); setNativePushOptOut(owner, false); pushFeedbackText = "Background push enabled. Send a test alert to check your phone."; }
      } else if (webPushEnabled(owner)) { await disableWebPush(target, owner); pushFeedbackText = "Background push disabled on this device."; }
      else { await enableWebPush(target, owner, brandName); pushFeedbackText = "Background push enabled. Send a test alert to check your phone."; }
    } catch (error) { pushFeedbackText = `Push setup failed: ${errorMessage(error)}`; }
    setStatus(pushFeedbackText);
    if (client === target) renderApp();
  });
  const testBackgroundPush = element("button", "text-button", "Send test alert");
  testBackgroundPush.type = "button";
  testBackgroundPush.disabled = !pushAvailable || !pushEnabled;
  testBackgroundPush.addEventListener("click", async () => {
    const target = client;
    const owner = currentSession?.userId;
    if (!target || !owner) return;
    testBackgroundPush.disabled = true;
    try { if (nativePushAvailable()) await sendNativePushTest(target, owner); else await sendWebPushTest(target, owner); pushFeedbackText = "Test alert sent to the push provider. Check this device's notifications."; }
    catch (error) { pushFeedbackText = `Test alert failed: ${errorMessage(error)}`; }
    if (client === target) renderApp();
  });
  const fullScreen = element("button", "recovery-button", "Allow full-screen calls");
  fullScreen.type = "button";
  fullScreen.hidden = true;
  fullScreen.addEventListener("click", () => void openFullScreenSettings());
  if (activeSection === "settings") void fullScreenCallsBlocked().then((blocked) => { fullScreen.hidden = !nativePushAvailable(); fullScreen.textContent = blocked ? "Allow full-screen calls" : "Full-screen calls: on"; }).catch(() => {});
  const header = element("div", "section-header");
  header.append(element("h2", "", "Rooms"));
  const chat = element("button", "icon-button");
  chat.append(icon("user-plus"));
  chat.type = "button";
  chat.ariaLabel = chat.title = "New chat";
  chat.addEventListener("click", newChat);
  const create = element("button", "icon-button");
  create.append(icon("users-three"));
  create.type = "button";
  create.ariaLabel = create.title = "New group";
  create.addEventListener("click", newGroup);
  header.append(chat, create);
  const search = element("input", "room-search");
  search.type = "search";
  search.placeholder = "Search rooms and messages";
  search.ariaLabel = "Search rooms";
  search.value = roomSearch;
  search.addEventListener("input", () => {
    roomSearch = search.value;
    for (const row of roomList.querySelectorAll<HTMLElement>(".room-row")) {
      row.hidden = !row.dataset.roomName?.includes(searchText());
    }
    clearTimeout(foundTimer);
    foundTimer = setTimeout(() => fillFoundMessages(found), 150);
  });
  const roomList = element("nav", "room-list");
  fillRoomList(roomList);
  const found = element("section", "found-messages");
  fillFoundMessages(found);
  sidebar.append(topBar, header, search, roomList, found);

  const content = element("section", "conversation");
  const room = activeRoomId ? client.getRoom(activeRoomId) : null;
  if (activeSection === "settings") {
    const panel = element("div", "section-panel");
    const profile = element("section", "settings-card");
    profile.append(element("h2", "", "Your account"));
    const profilePreview = pendingProfileUrl ? element("img", "room-avatar account-avatar") : ownAvatar(currentSession.userId);
    if (pendingProfileUrl && profilePreview instanceof HTMLImageElement) { profilePreview.src = pendingProfileUrl; profilePreview.alt = "Selected profile picture"; }
    const identity = element("div", "profile-identity");
    identity.append(profilePreview, element("span", "", currentSession.userId));
    profile.append(identity, memberIdLine(currentSession.userId, "Your ID: "));
    const nameForm = element("form", "display-name-form");
    const nameLabel = element("label", "field-label", "Display name");
    const nameInput = element("input");
    nameInput.type = "text";
    nameInput.maxLength = 50;
    nameInput.required = true;
    nameInput.value = displayNameDraft ?? displayName;
    nameInput.addEventListener("input", () => { displayNameDraft = nameInput.value; });
    nameLabel.append(nameInput);
    const saveName = element("button", "primary", "Save display name");
    saveName.type = "submit";
    const nameFeedback = element("p", "setting-feedback", "Your username stays the same.");
    nameForm.append(nameLabel, saveName, nameFeedback);
    nameForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const name = nameInput.value.trim();
      if (!name || name.length > 50) { nameFeedback.textContent = "Use a name of 1–50 characters."; return; }
      const target = client;
      if (!target) return;
      saveName.disabled = true;
      try {
        const delivered = await sendOwnName(target, name);
        ownDisplayName = name;
        displayNameDraft = null;
        setStatus(ownNameSaved() !== "sent" && client?.getRooms().some((room) => room.getMyMembership() === "join") && !delivered ? "Name saved on this device. Your chats get it when you are connected." : "Name saved");
        renderApp();
      } catch (error) { nameFeedback.textContent = `Could not save name: ${errorMessage(error)}`; saveName.disabled = false; }
    });
    profile.append(nameForm);
    const profileInput = element("input");
    profileInput.type = "file";
    profileInput.accept = "image/png,image/jpeg,image/webp";
    profileInput.className = "file-input";
    profileInput.ariaLabel = "Choose profile picture";
    const chooseProfile = element("button", "recovery-button", "Choose profile picture");
    chooseProfile.type = "button";
    chooseProfile.addEventListener("click", () => profileInput.click());
    const saveProfile = element("button", "primary", "Save profile picture");
    saveProfile.type = "button";
    const canSaveProfile = client.getRooms().some((room) => room.getMyMembership() === "join" && room.hasEncryptionStateEvent());
    saveProfile.disabled = !pendingProfilePicture || !canSaveProfile;
    profileInput.addEventListener("change", () => {
      const file = profileInput.files?.[0];
      profileInput.value = "";
      if (!file) return;
      if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > maxPictureBytes) {
        setStatus("Choose a PNG, JPEG, or WebP picture smaller than 5 MB.");
        return;
      }
      if (pendingProfileUrl) URL.revokeObjectURL(pendingProfileUrl);
      pendingProfilePicture = file;
      pendingProfileUrl = URL.createObjectURL(file);
      renderApp();
    });
    saveProfile.addEventListener("click", async () => {
      if (!pendingProfilePicture) return;
      const joined = client!.getRooms().filter((item) => item.getMyMembership() === "join" && item.hasEncryptionStateEvent()).map((item) => item.roomId);
      if (!joined.length) { setStatus("Join an encrypted room before sharing your picture."); return; }
      saveProfile.disabled = true;
      const saved = await sendSecurePicture(joined, pendingProfilePicture, "profile");
      if (saved) {
        if (pendingProfileUrl) URL.revokeObjectURL(pendingProfileUrl);
        pendingProfileUrl = null;
        pendingProfilePicture = null;
        renderApp();
      } else saveProfile.disabled = false;
    });
    const devices = element("button", "recovery-button", "View registered devices");
    devices.type = "button";
    devices.addEventListener("click", () => void showDevices());
    const updates = element("button", "recovery-button", "Check for app updates");
    updates.type = "button";
    updates.hidden = !updatesAvailable();
    updates.addEventListener("click", () => void offerUpdate(true));
    profile.append(profileInput, chooseProfile, saveProfile, element("p", "", canSaveProfile
      ? "The photo is encrypted and shared with members of your current rooms."
      : "Create or join an encrypted room before saving a profile picture."), devices, updates, logout);
    const passwordCard = element("section", "settings-card");
    passwordCard.append(withIcon(element("h2", "", "Change password"), "password"), element("p", "", "Your current password is required. Other devices will be signed out. Save your Matrix recovery key first so you can restore encrypted history when signing back in."));
    passwordCard.append(changePasswordForm());
    const appearance = element("section", "settings-card");
    appearance.append(withIcon(element("h2", "", "Appearance"), "palette"), element("p", "", "Choose how the app looks on this device."));
    const themeSelect = element("select", "theme-select");
    themeSelect.ariaLabel = "Theme";
    for (const [value, label] of [["system", "Use device setting"], ["light", "Light"], ["dark", "Dark"]]) {
      const option = element("option", "", label);
      option.value = value;
      themeSelect.append(option);
    }
    themeSelect.value = themePreference;
    const saveTheme = element("button", "primary", "Save appearance");
    saveTheme.type = "button";
    const themeFeedback = element("p", "setting-feedback", "");
    themeSelect.addEventListener("change", () => { themePreference = themeSelect.value; applyTheme(); themeFeedback.textContent = "Previewing. Save to keep this choice."; });
    saveTheme.addEventListener("click", () => { localStorage.setItem(themeKey, themePreference); themeFeedback.textContent = "Appearance saved on this device."; });
    appearance.append(themeSelect, saveTheme, themeFeedback);
    const privacy = element("section", "settings-card");
    privacy.append(withIcon(element("h2", "", "Privacy & recovery"), "shield-check"), element("p", "", "Messages and attachments in encrypted rooms are protected on your device before upload."), appLock, recovery, lostKey);
    const blockedPeople = client.getIgnoredUsers();
    if (blockedPeople.length) {
      privacy.append(element("h3", "", "Blocked people"));
      for (const userId of blockedPeople) {
        const row = element("div", "blocked-person");
        const undo = element("button", "text-button", "Unblock");
        undo.type = "button";
        undo.ariaLabel = `Unblock ${userId}`;
        undo.addEventListener("click", () => void setBlocked(userId, false));
        row.append(element("span", "", userId), undo);
        privacy.append(row);
      }
    }
    const notificationSettings = element("section", "settings-card");
    const ringtone = element("button", "recovery-button", ringtoneEnabled() ? "Incoming call ringtone: on" : "Incoming call ringtone: off");
    ringtone.type = "button";
    ringtone.addEventListener("click", () => { setRingtoneEnabled(!ringtoneEnabled()); renderApp(); });
    const testRingtone = element("button", "text-button", "Test ringtone");
    testRingtone.type = "button";
    testRingtone.addEventListener("click", async () => {
      if (openCalls().length) return;
      testRingtone.disabled = true;
      if (!ringtoneEnabled()) { setStatus("Turn on the incoming call ringtone first."); testRingtone.disabled = false; return; }
      const started = await startRingtone();
      if (!started) { setStatus("Browser audio is blocked. Tap Test ringtone again after interacting with the page."); testRingtone.disabled = false; return; }
      setTimeout(() => { stopRingtone(); testRingtone.disabled = false; }, 4800);
    });
    notificationSettings.append(withIcon(element("h2", "", "Notifications"), "bell"), element("p", "", "Alerts never contain message text. On iPhone, install the website to the Home Screen before enabling it."), alerts, backgroundPush, fullScreen, testBackgroundPush, element("p", "setting-feedback", pushFeedbackText || (pushEnabled ? "Background push is enabled on this device." : "Background push is off on this device.")), ringtone, testRingtone, typingToggle);
    if (!pushAvailable) notificationSettings.append(element("p", "setting-feedback", "Background push needs the HTTPS website in a supported browser."));
    const about = element("section", "settings-card");
    const aboutName = element("h2", "", brandName);
    aboutName.dataset.brandName = "";
    const credit = element("p", "", "Made by Sukh Randhawa · ");
    const creditLink = element("a", "", "techydezires.com");
    creditLink.href = "https://techydezires.com";
    creditLink.target = "_blank";
    creditLink.rel = "noopener noreferrer";
    credit.append(creditLink);
    about.append(aboutName, element("p", "", "App name and accent color are set in the local admin panel."), credit);
    panel.append(...Object.entries({ account: profile, notifications: notificationSettings, privacy, nearby: nearbyCard(), appearance, password: passwordCard, about }).map(([name, card]) => foldCard(name, card)));
    content.append(sectionHead("Settings"), panel);
  } else if (activeSection === "notifications") {
    content.append(...activityPanel(activity));
  } else if (activeSection === "calls") {
    content.append(...callsPanel(activity));
  } else if (!room) {
    const empty = element("div", "welcome");
    const welcome = element("div", "welcome-icon");
    welcome.append(icon("chats-circle"));
    empty.append(welcome, element("h2", "", "Stay connected across the team"), element("p", "", "Choose a conversation or create an encrypted room."));
    content.append(empty);
  } else {
    const top = element("header", "conversation-header");
    const back = element("button", "back-button");
    back.append(icon("caret-left"));
    back.ariaLabel = back.title = "Back to rooms";
    back.type = "button";
    back.addEventListener("click", () => { activeRoomId = null; renderApp(); });
    const heading = element("div", "room-heading");
    const ownId = currentSession.userId;
    const group = isGroupRoom(room);
    // The picture and name open the details, as people expect from other chat apps.
    const openInfo = element("div", "room-heading-open");
    openInfo.role = "button";
    openInfo.tabIndex = 0;
    openInfo.ariaLabel = group ? "Group info" : "Chat info";
    openInfo.addEventListener("click", () => roomDetails(room.roomId));
    openInfo.addEventListener("keydown", (event) => { if (event.key === "Enter" && event.target === openInfo) roomDetails(room.roomId); });
    heading.append(back, openInfo);
    const headingText = element("span", "room-heading-text");
    const membersOnline = room.getJoinedMembers().filter((member) => presenceCache.get(member.userId)?.presence === "online").length;
    const other = room.getJoinedMembers().find((member) => member.userId !== ownId);
    const activity = !group && room.getJoinedMemberCount() === 2 && other
      ? presenceLabel(other.userId)
      : `${membersOnline} of ${room.getJoinedMemberCount()} online`;
    const presence = element("small", "", nameMissing(room) && recoveryState !== "restore" ? `Group name not received yet · ${activity}` : activity);
    if (room.hasEncryptionStateEvent()) withIcon(presence, "lock-simple-fill");
    if (nameMissing(room) && recoveryState === "restore") {
      const unlock = element("button", "text-button name-locked", "Name locked. Enter recovery key");
      unlock.type = "button";
      unlock.addEventListener("click", (event) => { event.stopPropagation(); requestRecoveryKey(); });
      presence.replaceChildren(unlock);
    }
    headingText.append(element("h2", "", roomTitle(room, currentSession.userId)), presence);
    openInfo.append(roomAvatar(room, group ? undefined : onlyOther(room)), headingText);
    const roomActions = element("div", "room-actions");
    if (room.getMyMembership() === "join") {
      const searching = searchByRoom.has(room.roomId);
      const searchToggle = element("button", "icon-button search-toggle");
      searchToggle.append(icon(searching ? "x" : "magnifying-glass"));
      searchToggle.type = "button";
      searchToggle.ariaLabel = searching ? "Close search" : "Search this chat";
      searchToggle.title = searchToggle.ariaLabel;
      searchToggle.addEventListener("click", () => {
        if (searching) searchByRoom.delete(room.roomId); else searchByRoom.set(room.roomId, "");
        renderApp();
        root?.querySelector<HTMLInputElement>("input[aria-label='Search messages']")?.focus();
      });
      roomActions.append(searchToggle);
    }
    const more = element("details", "room-menu");
    more.open = openRoomMenu === room.roomId;
    more.addEventListener("toggle", () => { openRoomMenu = more.open ? room.roomId : null; });
    const moreLabel = element("summary");
    moreLabel.append(icon("dots-three-vertical"));
    moreLabel.ariaLabel = "More room options";
    moreLabel.title = "More room options";
    const menuItems = element("div", "room-menu-items");
    more.append(moreLabel, menuItems);
    menuItems.addEventListener("click", () => { more.open = false; openRoomMenu = null; });
    if (room.getMyMembership() === "join") {
      const muted = roomPushMuted(room);
      const mute = element("button", "text-button", muted ? `Unmute alerts${timedMutes()[room.roomId] ? ` (until ${shortTime(timedMutes()[room.roomId])})` : ""}` : "Mute alerts");
      mute.type = "button";
      mute.addEventListener("click", () => { if (muted) void muteRoom(room, null); else chooseMute(room); });
      menuItems.append(withIcon(mute, muted ? "bell" : "bell-slash"));
      const pin = element("button", "text-button", pinnedRoomIds.includes(room.roomId) ? "Unpin room" : "Pin room");
      pin.type = "button";
      pin.addEventListener("click", () => void togglePinnedRoom(room.roomId));
      menuItems.append(withIcon(pin, "push-pin"));
      const starred = element("button", "text-button", "Starred messages");
      starred.type = "button";
      starred.addEventListener("click", () => void showStarredMessages(room.roomId));
      menuItems.append(withIcon(starred, "star"));
      const wallpaper = element("button", "text-button", "Change background");
      wallpaper.type = "button";
      wallpaper.addEventListener("click", () => showRoomWallpaper(room.roomId));
      menuItems.append(withIcon(wallpaper, "image"));
      if (group && room.canInvite(ownId)) {
        const invite = element("button", "text-button", "Add members");
        invite.type = "button";
        invite.addEventListener("click", () => inviteForm(room.roomId));
        menuItems.append(withIcon(invite, "user-plus"));
      }
      const chatPartner = group ? undefined : onlyOther(room);
      if (chatPartner) {
        const block = element("button", "text-button", blocked(chatPartner) ? "Unblock" : "Block");
        block.type = "button";
        block.addEventListener("click", () => void setBlocked(chatPartner, !blocked(chatPartner)));
        menuItems.append(withIcon(block, "prohibit"));
      }
      const members = element("button", "text-button", group ? "Group info" : "Chat info");
      members.type = "button";
      members.addEventListener("click", () => roomDetails(room.roomId));
      menuItems.append(withIcon(members, "users-three"));
      if (room.hasEncryptionStateEvent() && room.getJoinedMemberCount() === 2 && !usesGroupCalls(room)) {
        for (const [label, video] of [["Voice call", false], ["Video call", true]] as const) {
          const callButton = element("button", "toolbar-call");
          callButton.append(icon(video ? "video-camera" : "phone"));
          callButton.type = "button";
          callButton.ariaLabel = label;
          callButton.title = label;
          callButton.addEventListener("click", () => void startCall(room.roomId, video));
          roomActions.append(callButton);
        }
      } else if (room.hasEncryptionStateEvent() && usesGroupCalls(room) && room.getJoinedMemberCount() <= maxGroupCallSize && client) {
        const live = groupCallPeople(client, room.roomId).length > 0;
        for (const [label, video] of (live ? [] : [["Group voice call", false], ["Group video call", true]]) as [string, boolean][]) {
          const callButton = element("button", "toolbar-call");
          callButton.append(icon(video ? "video-camera" : "phone"));
          callButton.type = "button";
          callButton.ariaLabel = label;
          callButton.title = label;
          callButton.addEventListener("click", () => void enterGroupCall(room, video));
          roomActions.append(callButton);
        }
      }
    }
    if (room.getMyMembership() === "join") {
      const clear = element("button", "text-button", "Clear chat on this device");
      clear.type = "button";
      clear.addEventListener("click", () => void clearRoomChat(room.roomId));
      menuItems.append(withIcon(clear, "broom"));
    }
    const remove = element("button", "text-button menu-danger", group ? "Leave group" : "Leave chat");
    remove.type = "button";
    remove.addEventListener("click", () => void removeRoom(room.roomId));
    menuItems.append(withIcon(remove, "sign-out"));
    roomActions.append(more);
    top.append(heading, roomActions);
    content.append(top);
    const inCallNow = client && room.getMyMembership() === "join" && room.hasEncryptionStateEvent() ? groupCallPeople(client, room.roomId) : [];
    if (inCallNow.length && usesGroupCalls(room)) {
      const bar = element("div", "group-call-bar");
      bar.append(element("p", "", `In the call: ${inCallNow.map((id) => senderName(room, id)).join(", ")}`));
      for (const [label, video] of [["Join with voice", false], ["Join with video", true]] as const) {
        const join = element("button", "live-call", video ? "Video" : "Voice");
        join.type = "button";
        join.ariaLabel = join.title = label;
        join.addEventListener("click", () => void enterGroupCall(room, video));
        bar.append(join);
      }
      content.append(bar);
    }
    if (room.getMyMembership() === "invite") {
      const invite = element("div", "invite-panel");
      invite.append(element("p", "", "You have been invited to this room."));
      const join = element("button", "primary", "Join room");
      join.addEventListener("click", async () => {
        try { await client!.joinRoom(room.roomId); renderApp(); }
        catch (error) { setStatus(`Could not join: ${errorMessage(error)}`); }
      });
      invite.append(join);
      content.append(invite);
    } else if (!room.hasEncryptionStateEvent()) {
      content.append(element("div", "warning", "This room is not encrypted. Messaging is disabled here."));
    } else {
      for (const userId of changedMembers.get(room.roomId) || []) {
        const warning = element("div", "warning trust-warning");
        warning.append(element("strong", "", `Security identity changed: ${senderName(room, userId)}`), element("span", "", `${userId} reset their encryption, or someone else is signed in as them. Sending is paused. Ask them in person or by phone before you accept.`));
        const accept = element("button", "text-button", "Accept new identity");
        accept.type = "button";
        accept.addEventListener("click", async () => {
          if (!client || !await confirmAction("Accept new identity?", `Accept only if ${userId} told you directly that they reset their encryption. They will be able to read new messages.`, "Accept")) return;
          try { await acceptIdentity(client, userId); await refreshRoomTrust(room.roomId); scheduleTrustRefresh(); }
          catch (error) { setStatus(`Could not accept: ${errorMessage(error)}`); }
        });
        warning.append(accept);
        content.append(warning);
      }
      const unverified = unverifiedMembers.get(room.roomId) || [];
      if (unverified.length) {
        const warning = element("div", "warning trust-warning");
        warning.append(element("strong", "", "Unverified devices in this room"), element("span", "", `Messages are still encrypted, but ${unverified.join(", ")} ${unverified.length === 1 ? "has" : "have"} at least one device this device has not verified. Verify before trusting who is reading this room.`));
        const openDetails = element("button", "text-button", "Review members");
        openDetails.type = "button";
        openDetails.addEventListener("click", () => roomDetails(room.roomId));
        warning.append(openDetails);
        content.append(warning);
      }
      const timeline = element("div", "timeline");
      timeline.dataset.roomId = room.roomId;
      const wallpaper = roomWallpapers[room.roomId] || "default";
      timeline.dataset.wallpaper = wallpaper.startsWith("#") ? "custom" : wallpaper;
      if (wallpaper.startsWith("#")) timeline.style.backgroundColor = wallpaper;
      const clearedAt = roomClearTime(room.roomId);
      if (!clearedAt && room.getLiveTimeline().getPaginationToken(sdk.EventTimeline.BACKWARDS)) {
        const earlier = element("button", "older-messages", "Load earlier messages");
        earlier.type = "button";
        earlier.addEventListener("click", async () => {
          if (!client || loadingHistory.has(room.roomId)) return;
          loadingHistory.add(room.roomId);
          earlier.disabled = true;
          earlier.textContent = "Loading…";
          try { await client.scrollback(room, 30); renderApp(); }
          catch (error) { setStatus(`Could not load history: ${errorMessage(error)}`); earlier.disabled = false; earlier.textContent = "Load earlier messages"; }
          finally { loadingHistory.delete(room.roomId); }
        });
        timeline.append(earlier);
      }
      const loaded = room.getLiveTimeline().getEvents();
      const byId = new Map(loaded.map((item) => [item.getId(), item]));
      const edits = new Map<string, MatrixEvent>();
      const reactions = new Map<string, Map<string, MatrixEvent[]>>();
      for (const item of loaded) {
        if (!readable(item)) continue;
        if (item.getType() === reactionType) {
          const { event_id: targetId, key } = item.getOriginalContent() as { event_id?: unknown; key?: unknown };
          if (typeof targetId !== "string" || typeof key !== "string" || !quickReactions.includes(key)) continue;
          const keys = reactions.get(targetId) || new Map<string, MatrixEvent[]>();
          const list = keys.get(key) || [];
          if (!list.some((other) => other.getSender() === item.getSender())) list.push(item);
          keys.set(key, list);
          reactions.set(targetId, keys);
          continue;
        }
        const relation = item.getRelation();
        if (!relation?.event_id) continue;
        if (item.getType() === "m.room.message" && relation.rel_type === "m.replace" && item.status !== EventStatus.NOT_SENT) {
          // Only the original sender can edit.
          if (byId.get(relation.event_id)?.getSender() !== item.getSender()) continue;
          const latest = edits.get(relation.event_id);
          if (!latest || latest.getTs() < item.getTs()) edits.set(relation.event_id, item);
        }
      }
      const shownContent = (item: MatrixEvent) => {
        const edit = edits.get(item.getId() || "");
        const replaced = edit?.getOriginalContent()["m.new_content"];
        return replaced && typeof replaced === "object" ? replaced as Record<string, unknown> : item.getOriginalContent();
      };
      const query = searchByRoom.get(room.roomId);
      if (query !== undefined) {
        const bar = element("div", "chat-search");
        const field = element("input");
        field.type = "search";
        field.placeholder = "Search loaded messages";
        field.ariaLabel = "Search messages";
        field.value = query;
        field.addEventListener("input", () => { searchByRoom.set(room.roomId, field.value); renderApp(); const again = root?.querySelector<HTMLInputElement>("input[aria-label='Search messages']"); again?.focus(); again?.setSelectionRange(field.value.length, field.value.length); });
        bar.append(field);
        content.append(bar);
      }
      const callEvents = new Set(["m.call.invite", "m.call.hangup", "m.call.reject"]);
      const directCalls = callLog(room, currentSession.userId, clearedAt);
      const groupCallsLeft = query?.trim() ? [] : groupCallLog(room, currentSession.userId, clearedAt).reverse();
      const addGroupCallsBefore = (at: number) => { while (groupCallsLeft.length && groupCallsLeft[0].at <= at) timeline.append(callEntry(groupCallsLeft.shift()!)); };
      const needle = query?.trim().toLocaleLowerCase();
      // Nobody can read what was sent before they joined, so leave those out.
      const history = room.getLiveTimeline().getEvents();
      const joinedAt = history.findIndex((event) => event.getType() === "m.room.member" && event.getStateKey() === currentSession!.userId && event.getContent().membership === "join" && event.getPrevContent().membership !== "join");
      const beforeJoining = new Set(history.slice(0, Math.max(0, joinedAt)).filter((event) => event.isDecryptionFailure()));
      const inGroup = group;
      const lines = new Map<MatrixEvent, string>();
      if (inGroup && !needle) for (const event of history) { const line = groupLine(room, event); if (line) lines.set(event, line); }
      // An own message still waiting to be sent has a status and is not encrypted yet.
      const messages = history.filter((event) => !blocked(event.getSender()) && !beforeJoining.has(event) && event.getTs() > clearedAt && !event.isRedacted() && (lines.has(event) || (!needle || (event.getType() === "m.room.message" && String(shownContent(event).body ?? "").toLocaleLowerCase().includes(needle))) && (event.isEncrypted() || event.status !== null) && ((event.getType() === "m.room.message" && event.getRelation()?.rel_type !== "m.replace") || callEvents.has(event.getType()) || event.isDecryptionFailure()) && (!messageExpiry(event) || messageExpiry(event)! > Date.now())));
      const mayDelete = inGroup && room.currentState.hasSufficientPowerLevelFor("redact", room.getMember(currentSession.userId)?.powerLevel ?? 0);
      let day = "";
      let previousSender: string | undefined;
      for (const event of messages) {
        const followsSame = previousSender === event.getSender();
        previousSender = undefined;
        addGroupCallsBefore(event.getTs());
        const date = dayName(event.getTs());
        if (date !== day) timeline.append(element("div", "day-heading", date));
        day = date;
        if (lines.has(event)) { timeline.append(element("div", "call-entry", lines.get(event))); continue; }
        if (callEvents.has(event.getType())) {
          if (event.getType() !== "m.call.invite") continue;
          const call = directCalls.find((item) => item.id === event.getId());
          if (call) timeline.append(callEntry(call));
          continue;
        }
        const own = event.getSender() === currentSession.userId;
        const bubble = element("article", `message${own ? " own" : ""}`);
        const eventId = event.getId();
        if (eventId) {
          bubble.dataset.eventId = eventId;
          bubble.dataset.eventTs = String(event.getTs());
          if (previousRoomId === room.roomId && !previousMessageIds.has(eventId) && event.getTs() > previousLatestMessageTs) bubble.classList.add("message-enter");
        }
        if (followsSame) bubble.classList.add("follows");
        if (inGroup && !own && !followsSame) {
          const sender = element("small", "sender", senderName(room, event.getSender()));
          sender.title = event.getSender() || "";
          bubble.append(sender);
        }
        const message = shownContent(event);
        const replyId = event.replyEventId;
        if (replyId) {
          const found = byId.get(replyId);
          const expiry = found && messageExpiry(found);
          const original = found && readable(found) && !(expiry && expiry <= Date.now()) ? found : undefined;
          const quote = element("button", "reply-quote");
          quote.type = "button";
          quote.append(element("strong", "", original ? senderName(room, original.getSender()) : "Reply"),
            element("span", "", original ? String(shownContent(original).body ?? "Attachment").slice(0, 120) : "Earlier message"));
          quote.addEventListener("click", () => {
            const target = root?.querySelector<HTMLElement>(`.message[data-event-id="${CSS.escape(replyId)}"]`);
            target?.scrollIntoView({ behavior: "smooth", block: "center" });
            target?.classList.add("flash");
            setTimeout(() => target?.classList.remove("flash"), 1200);
          });
          bubble.append(quote);
        }
        const pictureMarker = flag(message, "picture") as { kind?: string } | undefined;
        if (pictureMarker) {
          // Only an admin's picture becomes the group's, so only that one is announced.
          if (pictureMarker.kind !== "room") timeline.append(element("div", "call-entry", `Profile picture updated by ${senderName(room, event.getSender())}`));
          else if ((room.getMember(event.getSender() ?? "")?.powerLevel ?? 0) >= 50) timeline.append(element("div", "call-entry", `${personOrYou(room, event.getSender())} changed the ${inGroup ? "group" : "chat"} picture`));
          continue;
        }
        if (flag(message, "screenshot") === true) {
          timeline.append(element("div", "call-entry", `${senderName(room, event.getSender())} ${captureText(captureKind(flag(message, "capture_kind")))} · ${new Date(event.getTs()).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`));
          continue;
        }
        if (flag(message, "view_once_receipt")) {
          timeline.append(element("div", "call-entry", `View-once attachment opened by ${senderName(room, event.getSender())}`));
          continue;
        }
        const body = typeof message.body === "string" ? message.body : "Attachment";
        const media = message.file as EncryptedMedia | undefined;
        const isMedia = message.msgtype === "m.image" || message.msgtype === "m.file" || message.msgtype === "m.audio";
        if (event.isDecryptionFailure()) {
          bubble.append(element("p", "", "Unable to decrypt on this device. Older messages may need key recovery."));
        } else if (isMedia && media?.url && eventId && flag(message, "view_once") === true) {
          bubble.append(element("p", "", `View-once: ${body}`));
          if (own) bubble.append(element("small", "muted", "Waiting for recipient to open"));
          else if (viewedOnce(eventId)) bubble.append(element("small", "muted", "Already opened on this device"));
          else {
            const open = element("button", "media-action", message.msgtype === "m.audio" ? "Play once" : "Open once");
            open.type = "button";
            open.addEventListener("click", () => void openOnceMedia(room.roomId, eventId, media, message.info?.mimetype, body));
            bubble.append(open);
          }
        } else if (isMedia && media?.url && eventId) {
          const mime = message.info?.mimetype;
          const filename = typeof message.filename === "string" && message.filename ? message.filename : body;
          const isVideo = typeof mime === "string" && mime.startsWith("video/");
          const isPhoto = message.msgtype === "m.image" && previewableImage(mime);
          const cachedUrl = mediaUrlFor(eventId);
          const save = () => void saveMedia(eventId, media, mime, filename);
          if (cachedUrl && (message.msgtype === "m.audio" || isVideo)) {
            bubble.append(playerElement(eventId, cachedUrl, isVideo ? filename : `Voice message from ${event.getSender() || "unknown"}`, isVideo));
          } else if (isPhoto) {
            bubble.append(photoButton(eventId, media, mime, filename, save, Number(message.info?.size)));
          } else if (isVideo || message.msgtype === "m.audio") {
            const load = element("button", "media-action", isVideo ? "Play video" : "Play voice message");
            load.type = "button";
            load.addEventListener("click", () => void openMedia(eventId, media, mime));
            bubble.append(withIcon(load, "play-fill"));
          }
          if (message.msgtype !== "m.audio" && !isPhoto) {
            const download = element("button", "media-action", isVideo ? "Save video" : "Save file");
            download.type = "button";
            download.addEventListener("click", save);
            bubble.append(withIcon(download, "download-simple"));
          }
          // Photos show only a caption; other files also need their name.
          if (body !== filename || !(isPhoto || message.msgtype === "m.audio")) bubble.append(element("p", "media-caption", body === filename || isPhoto ? body : `${filename}\n${body}`));
        } else if (isMedia) {
          bubble.append(element("p", "", "Encrypted attachment unavailable."));
        } else {
          const paragraph = element("p");
          paragraph.append(typeof message.body === "string" ? linkedText(message.body) : "Message unavailable.");
          bubble.append(paragraph);
        }
        let chipRow: HTMLElement | undefined;
        const keys = eventId ? reactions.get(eventId) : undefined;
        if (keys?.size) {
          const chips = element("div", "reaction-row");
          for (const [key, list] of keys) {
            const mine = list.find((item) => item.getSender() === currentSession!.userId);
            const chip = element("button", `reaction-chip${mine ? " mine" : ""}`, `${key} ${list.length}`);
            chip.type = "button";
            chip.title = list.map((item) => senderName(room, item.getSender())).join(", ");
            chip.addEventListener("click", () => void toggleReaction(room, eventId!, key, mine));
            chips.append(chip);
          }
          chipRow = chips;
        }
        const meta = element("div", "message-meta");
        if (eventId && edits.has(eventId)) meta.append(element("span", "edited-mark", "edited"));
        meta.append(element("time", "", event.getTs() > 0 ? new Date(event.getTs()).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "Now"));
        if (own) {
          const failed = event.status === EventStatus.NOT_SENT || event.status === EventStatus.CANCELLED;
          const pending = event.status === EventStatus.ENCRYPTING || event.status === EventStatus.SENDING || event.status === EventStatus.QUEUED;
          const readCount = eventId ? room.getJoinedMembers().filter((member) => member.userId !== currentSession!.userId && room.hasUserReadEvent(member.userId, eventId)).length : 0;
          const delivery = element("span", "delivery-status", failed ? "Not sent" : "");
          withIcon(delivery, failed ? "warning-circle" : pending ? "clock" : readCount ? "checks" : "check");
          if (readCount) delivery.classList.add("read");
          delivery.title = failed ? "Message was not delivered" : pending ? "Sending message" : readCount ? `Read by ${readCount}` : "Delivered to server; recipient delivery is unknown";
          delivery.ariaLabel = delivery.title;
          meta.append(delivery);
          if (event.status === EventStatus.NOT_SENT) {
            const retry = element("button", "message-action", "Retry");
            const discard = element("button", "message-action", "Discard");
            retry.type = discard.type = "button";
            retry.addEventListener("click", () => { retry.disabled = true; const target = client; if (target) void requireKnownIdentities(target, room).then(() => target.resendEvent(event, room)).catch((error) => { setStatus(`Still not sent: ${errorMessage(error)}`); retry.disabled = false; }); });
            discard.addEventListener("click", () => { client?.cancelPendingEvent(event); renderApp(); });
            meta.append(retry, discard);
          }
        }
        const sent = eventId?.startsWith("$") && !event.isDecryptionFailure();
        const viewOnce = flag(message, "view_once") === true;
        const reply = sent && room.maySendMessage() ? () => { const wasEditing = editingByRoom.delete(room.roomId); if (wasEditing) draftTextByRoom.delete(room.roomId); replyToByRoom.set(room.roomId, eventId!); renderApp(); focusComposer(wasEditing ? "" : undefined); } : undefined;
        const openMenu = () => {
          const items: MenuItem[] = [];
          if (reply) items.push({ icon: "arrow-bend-up-left", label: "Reply", run: reply });
          if (sent && message.msgtype === "m.text" && !viewOnce) items.push({ icon: "copy", label: "Copy", run: () => void navigator.clipboard.writeText(String(message.body ?? "")).then(() => setStatus("Message copied"), () => setStatus("Could not copy the message")) });
          if (sent && !viewOnce && !messageExpiry(event)) items.push({ icon: "arrow-bend-up-right", label: "Forward", run: () => forwardMessage(message) });
          if (reply && own && message.msgtype === "m.text" && !viewOnce) items.push({ icon: "pencil-simple", label: "Edit", run: () => {
            replyToByRoom.delete(room.roomId);
            editingByRoom.set(room.roomId, eventId!);
            draftTextByRoom.set(room.roomId, String(message.body ?? ""));
            renderApp();
            focusComposer(String(message.body ?? ""));
          } });
          if (sent && !viewOnce && !messageExpiry(event)) items.push({ icon: "star", label: starred ? "Remove star" : "Star message", run: () => void toggleStarredMessage(room.roomId, eventId!) });
          if (own) items.push({ icon: "info", label: "Info", run: () => showMessageInfo(room, event) });
          if (sent && (own || mayDelete)) items.push({ icon: "trash", label: "Delete message", danger: true, run: () => void deleteMessage(room.roomId, eventId!) });
          const choices = reply ? quickReactions.map((key) => {
            const mine = keys?.get(key)?.find((item) => item.getSender() === currentSession!.userId);
            return { key, mine: Boolean(mine), run: () => void toggleReaction(room, eventId!, key, mine) };
          }) : [];
          if (items.length) openMessageMenu(bubble, choices, items);
        };
        const starred = starredMessages.some((ref) => ref.roomId === room.roomId && ref.eventId === eventId);
        if (starred) { const mark = element("span", "star-mark"); mark.append(icon("star-fill")); meta.prepend(mark); }
        bubble.append(meta);
        if (chipRow) bubble.append(chipRow);
        if (own || sent) {
          const more = element("button", "message-more");
          more.append(icon("dots-three-vertical"));
          more.type = "button";
          more.ariaLabel = more.title = "Message options";
          more.addEventListener("click", openMenu);
          bubble.append(more);
          addMessageGestures(bubble, openMenu, reply);
        }
        previousSender = event.getSender();
        timeline.append(bubble);
      }
      const noCalls = !groupCallsLeft.length;
      addGroupCallsBefore(Infinity);
      const nearby = needle ? [] : nearbyBubbles(room.roomId, currentSession.userId, clearedAt, (id) => blocked(id) ? null : inGroup ? senderName(room, id) : "");
      timeline.append(...nearby);
      if (messages.length === 0 && noCalls && !nearby.length) timeline.append(element("p", "empty-timeline", needle ? "No loaded messages match. Load earlier messages to search further back." : clearedAt ? "Chat cleared on this device. New messages will appear here." : "This encrypted room is ready for its first message."));
      content.append(timeline);
      const typers = room.getJoinedMembers().filter((member) => member.typing && !blocked(member.userId) && member.userId !== currentSession!.userId);
      content.append(element("div", "typing-line", typers.length ? `${typers.slice(0, 3).map((member) => senderName(room, member.userId)).join(", ")} ${typers.length === 1 ? "is" : "are"} typing…` : ""));
      const replyId = replyToByRoom.get(room.roomId);
      const editId = editingByRoom.get(room.roomId);
      if ((replyId || editId) && room.maySendMessage()) {
        const target = byId.get((editId || replyId)!);
        const context = element("div", "compose-context");
        context.append(element("span", "", editId ? "Editing message" : `Replying to ${target ? senderName(room, target.getSender()) : "message"}: ${target ? String(shownContent(target).body ?? "").slice(0, 80) : ""}`));
        const cancelContext = element("button", "text-button", "Cancel");
        cancelContext.type = "button";
        cancelContext.addEventListener("click", () => {
          replyToByRoom.delete(room.roomId);
          if (editingByRoom.delete(room.roomId)) { draftTextByRoom.delete(room.roomId); focusComposer(""); }
          renderApp();
        });
        context.append(cancelContext);
        content.append(context);
      }
      if (!room.maySendMessage()) {
        content.append(element("div", "warning", "Only room moderators can post here."));
      } else {
      const form = element("form", "composer");
      form.dataset.roomId = room.roomId;
      const expirySelect = element("select", "expiry-select");
      expirySelect.ariaLabel = "Disappearing messages timer";
      expirySelect.title = "New messages from you disappear after this time";
      for (const [duration, label] of expiryChoices) {
        const option = element("option", "", label);
        option.value = String(duration);
        expirySelect.append(option);
      }
      expirySelect.value = String(disappearingDuration(room.roomId));
      expirySelect.addEventListener("change", () => setExpiry(room.roomId, expirySelect.value, expirySelect.selectedOptions[0].textContent ?? ""));
      const input = element("textarea");
      input.rows = 1;
      input.placeholder = "Message";
      input.value = draftTextByRoom.get(room.roomId) || "";
      input.ariaLabel = "Message";
      input.required = true;
      input.maxLength = 10000;
      const mentions = element("div", "mention-list");
      mentions.hidden = true;
      const people = room.getJoinedMembers().filter((member) => member.userId !== currentSession!.userId).map((member) => ({ userId: member.userId, name: senderName(room, member.userId) }));
      const suggest = () => {
        const typed = people.length > 1 && /(?:^|\s)@([^\s@]*)$/.exec(input.value.slice(0, input.selectionStart));
        const found = typed ? people.filter((person) => person.name.toLocaleLowerCase().startsWith(typed[1].toLocaleLowerCase()) || person.userId.slice(1).startsWith(typed[1].toLowerCase())).slice(0, 5) : [];
        mentions.hidden = !found.length;
        mentions.replaceChildren(...found.map((person) => {
          const pick = element("button", "", person.name);
          pick.type = "button";
          pick.addEventListener("pointerdown", (event) => event.preventDefault());
          pick.addEventListener("click", () => {
            const end = input.selectionStart;
            input.setRangeText(`@${person.name} `, end - (typed as RegExpExecArray)[1].length - 1, end, "end");
            draftTextByRoom.set(room.roomId, input.value);
            mentions.hidden = true;
            fitComposer(input);
            input.focus();
          });
          return pick;
        }));
      };
      input.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && !mentions.hidden) { mentions.hidden = true; return; }
        // On phones Enter starts a new line, as in other messengers.
        if (event.key !== "Enter" || event.shiftKey || event.isComposing || matchMedia("(pointer:coarse)").matches) return;
        event.preventDefault();
        if (!mentions.hidden) mentions.querySelector("button")?.click(); else form.requestSubmit();
      });
      input.addEventListener("input", () => {
        fitComposer(input);
        suggest();
        draftTextByRoom.set(room.roomId, input.value);
        if (localStorage.getItem(typingShareKey) !== "off" && input.value && Date.now() - lastTypingSent > 3000) {
          lastTypingSent = Date.now();
          void client?.sendTyping(room.roomId, true, 5000).catch(() => {});
        }
      });
      const send = element("button", "primary send-button");
      send.append(icon("paper-plane-right-fill"));
      send.type = "submit";
      send.ariaLabel = send.title = "Send";
      // Keeps the phone keyboard open.
      send.addEventListener("pointerdown", (event) => event.preventDefault());
      const attach = element("button", "attach-button");
      attach.type = "button";
      attach.title = "Attach file";
      attach.ariaLabel = "Attach file";
      attach.append(icon("paperclip"));
      const fileInput = element("input");
      fileInput.type = "file";
      fileInput.className = "file-input";
      fileInput.ariaLabel = "Choose media to send";
      fileInput.multiple = true;
      const choose = (accept: string, camera = false) => {
        fileInput.accept = accept;
        fileInput.multiple = !camera;
        if (camera) fileInput.setAttribute("capture", "environment"); else fileInput.removeAttribute("capture");
        fileInput.click();
      };
      attach.addEventListener("click", () => {
        if (!matchMedia("(pointer:coarse)").matches) { choose(""); return; }
        openMessageMenu(attach, [], [
          { icon: "image", label: "Photos and videos", run: () => choose("image/*,video/*") },
          { icon: "camera", label: "Take a photo", run: () => choose("image/*", true) },
          { icon: "file", label: "File", run: () => choose("") },
        ]);
      });
      fileInput.addEventListener("change", () => {
        sendAttachmentDialog(room.roomId, [...fileInput.files ?? []].slice(0, 20));
        fileInput.value = "";
      });
      const takeFiles = (event: ClipboardEvent | DragEvent, data: DataTransfer | null) => {
        const files = [...data?.files ?? []];
        if (!files.length) return;
        event.preventDefault();
        sendAttachmentDialog(room.roomId, files.slice(0, 20));
      };
      input.addEventListener("paste", (event) => takeFiles(event, event.clipboardData));
      content.addEventListener("dragover", (event) => { if (event.dataTransfer?.types.includes("Files")) event.preventDefault(); });
      content.addEventListener("drop", (event) => takeFiles(event, event.dataTransfer));
      const record = element("button", "record-button");
      record.append(icon("microphone"));
      record.type = "button";
      record.title = "Record voice message";
      record.ariaLabel = "Record voice message";
      record.addEventListener("click", () => void recordVoiceMessage(room.roomId));
      const expiry = element("label", "expiry");
      expiry.append(icon("timer"), expirySelect);
      form.append(mentions, fileInput, attach, expiry, input, record, send);
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const body = input.value.trim();
        if (!body) return;
        if (!client?.getRoom(room.roomId)?.hasEncryptionStateEvent()) {
          setStatus("Message blocked: encryption is not enabled in this room.");
          return;
        }
        const ttl = disappearingDuration(room.roomId);
        const editId = editingByRoom.get(room.roomId);
        const replyId = replyToByRoom.get(room.roomId);
        // Cleared at once, so the next message can be typed while this one is sent.
        editingByRoom.delete(room.roomId);
        replyToByRoom.delete(room.roomId);
        draftTextByRoom.delete(room.roomId);
        input.value = "";
        fitComposer(input);
        const mentioned = mentionedIn(body, people);
        try {
          await requireKnownIdentities(client, room);
          if (!editId && await sendNearby(client, room.roomId, body, ttl)) return;
          if (editId) {
            const edited = room.findEventById(editId);
            const expiresIn = edited && flag(edited.getOriginalContent(), "expires_in_ms");
            await client.sendMessage(room.roomId, {
              msgtype: sdk.MsgType.Text,
              body: `* ${body}`,
              "m.new_content": { msgtype: sdk.MsgType.Text, body },
              "m.relates_to": { rel_type: "m.replace", event_id: editId },
              ...(expiresIn ? { [customKey("expires_in_ms")]: expiresIn } : {}),
            } as RoomMessageEventContent);
          } else {
            await client.sendMessage(room.roomId, {
              msgtype: sdk.MsgType.Text,
              body,
              ...(mentioned.length ? { "m.mentions": { user_ids: mentioned } } : {}),
              ...(replyId ? { "m.relates_to": { "m.in_reply_to": { event_id: replyId } } } : {}),
              ...(ttl ? { [customKey("expires_in_ms")]: ttl } : {}),
            } as RoomMessageEventContent);
          }
          lastTypingSent = 0;
          void client.sendTyping(room.roomId, false, 0).catch(() => {});
          renderApp();
        } catch (error) {
          // Give the text back unless something new was typed, or it is shown in the chat with Retry.
          const failed = room.getLiveTimeline().getEvents().find((event) => event.status === EventStatus.NOT_SENT && event.getOriginalContent().body === (editId ? `* ${body}` : body));
          // A failed edit has no bubble of its own, so it only goes back to the message box.
          if (failed && editId) client?.cancelPendingEvent(failed);
          // The server did not answer, so the message goes through nearby phones when they are on.
          if (failed && !editId && error instanceof ConnectionError && client && await sendNearby(client, room.roomId, body, ttl, failed.getTxnId() ?? "").catch(() => false)) { client.cancelPendingEvent(failed); return; }
          const shown = failed && !editId;
          if (!draftTextByRoom.get(room.roomId) && !editingByRoom.has(room.roomId) && !replyToByRoom.has(room.roomId) && !shown) {
            input.value = body;
            draftTextByRoom.set(room.roomId, body);
            if (editId) editingByRoom.set(room.roomId, editId);
            else if (replyId) replyToByRoom.set(room.roomId, replyId);
          }
          setStatus(`Send failed: ${errorMessage(error)}`);
          renderApp();
        }
      });
      content.append(form);
      }
    }
  }
  app.append(nav, sidebar, content);
  const liveApp = keepComposer ? root!.querySelector<HTMLElement>(".app-shell") : null;
  const liveContent = liveComposer?.parentElement;
  if (keepComposer && liveApp && liveContent && liveContent.parentElement === liveApp) {
    content.querySelector(".composer")?.remove();
    liveApp.className = app.className;
    for (const child of [...liveContent.children]) if (child !== liveComposer) child.remove();
    liveContent.className = content.className;
    liveComposer!.before(...content.children);
    for (const child of [...liveApp.children]) if (child !== liveContent) child.remove();
    liveApp.prepend(nav, sidebar);
  } else {
    if (keepComposer) root!.replaceChildren();
    root!.append(app);
  }
  if (sameSection) for (const [part, top] of scrolled) { const box = top && root!.querySelector(part); if (box) box.scrollTop = top; }
  const timeline = root!.querySelector<HTMLElement>(".timeline");
  if (timeline) {
    // Sending always shows the message you just sent.
    const sent = timeline.querySelector(".message-enter.own");
    const distance = !sent && previousRoomId === timeline.dataset.roomId && previousDistanceFromBottom > 100 ? previousDistanceFromBottom : 0;
    timeline.scrollTop = timeline.scrollHeight - timeline.clientHeight - distance;
    const latest = element("button", "jump-latest");
    latest.type = "button";
    latest.ariaLabel = latest.title = "Go to the newest message";
    latest.append(icon("caret-down"));
    const update = () => { latest.hidden = timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 300; };
    latest.addEventListener("click", () => timeline.scrollTo({ top: timeline.scrollHeight, behavior: "smooth" }));
    timeline.addEventListener("scroll", update, { passive: true });
    update();
    timeline.append(latest);
  }
  trackHistory();
  if (wasComposing && !keepComposer) root!.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();
}

async function deleteMessage(roomId: string, eventId: string): Promise<void> {
  const target = client;
  if (!target || !await confirmAction("Delete message?", "This removes the message from room history for all members. Copies already saved by others cannot be erased.", "Delete message")) return;
  try {
    await redactMessage(target, roomId, eventId);
    if (client === target) { setStatus("Message deleted"); renderApp(); }
  } catch (error) {
    if (client === target) setStatus(`Could not delete message: ${errorMessage(error)}`);
  }
}

async function clearRoomChat(roomId: string): Promise<void> {
  const room = client?.getRoom(roomId);
  if (!room || !await confirmAction("Clear chat on this device?", "Messages already received will be hidden in this browser. Other members and your other devices keep their copies.", "Clear chat")) return;
  localStorage.setItem(accountRoomKey("clear", roomId), String(Date.now()));
  setStatus("Chat cleared on this device");
  renderApp();
}

async function removeRoom(roomId: string): Promise<void> {
  const target = client;
  const room = target?.getRoom(roomId);
  const others = room?.getJoinedMembers().filter((member) => member.userId !== currentSession?.userId) ?? [];
  const lastAdmin = others.length > 0 && (room?.getMember(currentSession?.userId ?? "")?.powerLevel ?? 0) >= 50 && !others.some((member) => member.powerLevel >= 50);
  const what = room && isGroupRoom(room) ? "group" : "chat";
  if (!target || !await confirmAction(`Leave this ${what}?`, `You leave this ${what} and it is removed from your account. ${what === "group" ? "Other members keep" : "The other person keeps"} it and its history.${lastAdmin && what === "group" ? " You are the only admin: make someone else an admin in Group info first, or nobody can manage it." : ""}`, `Leave ${what}`)) return;
  let left = false;
  try {
    // Once out of the room, this account can no longer delete its expiring messages.
    for (const item of duePending(currentSession?.userId || "", Infinity)) {
      if (item.roomId !== roomId) continue;
      await redactMessage(target, roomId, item.eventId).catch(() => {});
      dropPending(currentSession?.userId || "", item.eventId);
    }
    // Only someone at the top level can appoint admins, so the last one to leave passes that on.
    const appoints = (userId: string) => Boolean(room?.currentState.maySendStateEvent("m.room.power_levels", userId));
    const admins = others.filter((member) => member.powerLevel >= 50).map((member) => member.userId);
    if (what === "group" && admins.length && appoints(currentSession?.userId ?? "") && !others.some((member) => appoints(member.userId))) await target.setPowerLevel(roomId, admins, 100);
    await target.leave(roomId);
    left = true;
    await target.forget(roomId);
    if (client === target) {
      activeRoomId = null;
      clearMediaUrls();
      setStatus(`You left the ${what}`);
      renderApp();
    }
  } catch (error) {
    if (client === target) {
      if (left) activeRoomId = null;
      setStatus(`${left ? `Left the ${what}, but could not remove it from your account` : `Could not leave the ${what}`}: ${errorMessage(error)}`);
      renderApp();
    }
  }
}

function previewableImage(mime: unknown): boolean {
  return typeof mime === "string" && ["image/png", "image/jpeg", "image/gif", "image/webp", "image/avif"].includes(mime);
}

function sendAttachmentDialog(roomId: string, files: File[]): void {
  if (!files.length) return;
  const dialog = recoveryDialog(files.length === 1 ? "Send attachment" : `Send ${files.length} attachments`);
  const form = element("form", "recovery-form");
  const list = element("div", "attachment-list");
  const previews: string[] = [];
  for (const file of files) {
    const row = element("div", "attachment-row");
    if (previewableImage(file.type)) {
      const image = element("img");
      image.src = URL.createObjectURL(file);
      image.alt = "";
      previews.push(image.src);
      row.append(image);
    }
    row.append(element("span", "", `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB`));
    list.append(row);
  }
  dialog.addEventListener("close", () => { for (const url of previews) URL.revokeObjectURL(url); });
  const caption = element("input");
  caption.placeholder = "Add a caption (optional)";
  caption.ariaLabel = "Caption";
  caption.maxLength = 2000;
  const option = (text: string) => {
    const label = element("label", "once-option");
    const box = element("input");
    box.type = "checkbox";
    label.append(box, element("span", "", text));
    return [label, box] as const;
  };
  const [onceLabel, once] = option("View once (this app will hide it after opening)");
  const [originalLabel, original] = option("Send photos as original files. They can contain the place where they were taken");
  originalLabel.hidden = !files.some((file) => ["image/jpeg", "image/png", "image/webp"].includes(file.type));
  const feedback = element("p", "status");
  const send = element("button", "primary", "Send encrypted attachment");
  send.type = "submit";
  const cancel = element("button", "text-button", "Cancel");
  cancel.type = "button";
  cancel.addEventListener("click", () => dialog.close());
  form.append(list, caption, onceLabel, originalLabel, feedback, send, cancel);
  const waiting = [...files];
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    send.disabled = true;
    while (waiting.length && dialog.open) {
      feedback.textContent = files.length > 1 ? `Sending ${files.length - waiting.length + 1} of ${files.length}…` : "Sending…";
      let file = waiting[0];
      try { if (!original.checked) file = await preparePhoto(file) ?? file; }
      catch { feedback.textContent = "This photo could not be prepared. Tick “original files” to send it as it is."; send.disabled = false; return; }
      // The caption goes with the last one, so it reads after the photos.
      if (!await sendMedia(roomId, file, undefined, once.checked, waiting.length === 1 ? caption.value.trim() : "")) { feedback.textContent = statusText; send.disabled = false; return; }
      waiting.shift();
    }
    dialog.close();
  });
  dialog.append(form);
}

async function sendMedia(roomId: string, file: File, voiceDurationMs?: number, viewOnce = false, caption = ""): Promise<boolean> {
  const target = client;
  if (!target?.getRoom(roomId)?.hasEncryptionStateEvent()) { setStatus("Attachment blocked: encryption is not enabled in this room."); return false; }
  if (file.size > maxMediaBytes) { setStatus("Attachment must be 100 MB or smaller."); return false; }
  setStatus(`Encrypting ${file.name}…`);
  try {
    await requireKnownIdentities(target, target.getRoom(roomId)!);
    const encrypted = await encryptMedia(file);
    if (client !== target) return false;
    setStatus(`Uploading encrypted ${file.name}…`);
    const uploaded = await target.uploadContent(encrypted.ciphertext, {
      type: "application/octet-stream",
      includeFilename: false,
    });
    if (client !== target) return false;
    const content = {
      body: caption || file.name || "Attachment",
      filename: file.name || "Attachment",
      file: { ...encrypted.details, url: uploaded.content_uri },
      info: { mimetype: file.type || "application/octet-stream", size: file.size, ...(voiceDurationMs === undefined ? {} : { duration: voiceDurationMs }) },
      ...(disappearingDuration(roomId) ? { [customKey("expires_in_ms")]: disappearingDuration(roomId) } : {}),
      ...(viewOnce ? { [customKey("view_once")]: true } : {}),
    };
    if (voiceDurationMs !== undefined) await target.sendMessage(roomId, { ...content, body: "Voice message", msgtype: sdk.MsgType.Audio });
    else if (previewableImage(file.type)) await target.sendMessage(roomId, { ...content, msgtype: sdk.MsgType.Image });
    else await target.sendMessage(roomId, { ...content, msgtype: sdk.MsgType.File });
    if (client === target) { setStatus("Encrypted attachment sent"); renderApp(); }
    return true;
  } catch (error) {
    if (client === target) setStatus(`Attachment failed: ${errorMessage(error)}`);
    return false;
  }
}

async function sendSecurePicture(roomIds: string[], file: File, kind: PictureKind): Promise<boolean> {
  const target = client;
  const owner = currentSession?.userId;
  if (!target || !owner) return false;
  if (!(["image/png", "image/jpeg", "image/webp"].includes(file.type)) || file.size > maxPictureBytes) {
    setStatus("Choose a PNG, JPEG, or WebP picture smaller than 5 MB.");
    return false;
  }
  if (roomIds.some((id) => !target.getRoom(id)?.hasEncryptionStateEvent())) {
    setStatus("Picture blocked: every target room must be encrypted.");
    return false;
  }
  setStatus("Encrypting picture…");
  try {
    const encrypted = await encryptMedia(file);
    if (client !== target) return false;
    const uploaded = await target.uploadContent(encrypted.ciphertext, { type: "application/octet-stream", includeFilename: false });
    if (client !== target) return false;
    const content = {
      body: kind === "room" ? "Room picture" : "Profile picture",
      msgtype: sdk.MsgType.Image,
      file: { ...encrypted.details, url: uploaded.content_uri },
      info: { mimetype: file.type, size: file.size },
      [customKey("picture")]: { kind, owner },
    };
    let sent = 0;
    const refs: { roomId: string; eventId: string }[] = [];
    for (const roomId of roomIds) {
      if (client !== target) return false;
      try {
        await requireKnownIdentities(target, target.getRoom(roomId)!);
        const response = await target.sendMessage(roomId, content as RoomMessageEventContent);
        sent++;
        if (kind === "profile" && response.event_id) refs.push({ roomId, eventId: response.event_id });
      }
      catch { /* Continue sharing to other rooms. */ }
    }
    if (kind === "profile" && refs.length) {
      try { await target.setAccountData(profilePictureAccountData as never, { refs: refs.slice(0, 20) } as never); }
      catch (error) { setStatus(`Picture was shared but could not be saved to your profile: ${errorMessage(error)}`); return false; }
    }
    setStatus(sent === roomIds.length ? "Encrypted picture shared" : `Picture shared to ${sent} of ${roomIds.length} rooms`);
    shareSoon(target, renderDetails);
    renderApp();
    return sent > 0;
  } catch (error) { if (client === target) setStatus(`Picture failed: ${errorMessage(error)}`); return false; }
}

async function recordVoiceMessage(roomId: string): Promise<void> {
  if (activeVoiceRecorder || !client?.getRoom(roomId)?.hasEncryptionStateEvent()) return;
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    setStatus("Voice recording is unavailable in this browser.");
    return;
  }
  const dialog = recoveryDialog("Voice message");
  dialog.classList.add("voice-dialog");
  const status = element("p", "", "Allow microphone access to start recording.");
  const timer = element("strong", "voice-timer", "0:00");
  const preview = element("audio", "voice-playback");
  preview.controls = true;
  preview.hidden = true;
  const onceLabel = element("label", "once-option");
  const once = element("input");
  once.type = "checkbox";
  onceLabel.append(once, element("span", "", "Play once"));
  const controls = element("div", "voice-controls");
  const stop = element("button", "primary", "Stop recording");
  const send = element("button", "primary", "Send voice message");
  send.hidden = true;
  const cancel = element("button", "text-button", "Cancel");
  controls.append(stop, send, cancel);
  dialog.append(status, timer, preview, onceLabel, controls);
  let previewUrl: string | null = null;
  let recordedFile: File | null = null;
  let elapsed = 0;
  let tick: ReturnType<typeof setInterval> | null = null;
  let limit: ReturnType<typeof setTimeout> | null = null;
  let discarded = false;
  const cleanup = () => {
    if (tick) clearInterval(tick);
    if (limit) clearTimeout(limit);
    if (activeVoiceRecorder?.state === "recording") activeVoiceRecorder.stop();
    activeVoiceStream?.getTracks().forEach((track) => track.stop());
    activeVoiceRecorder = null;
    activeVoiceStream = null;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  };
  dialog.addEventListener("close", () => { discarded = true; cleanup(); });
  cancel.addEventListener("click", () => dialog.close());
  stop.addEventListener("click", () => activeVoiceRecorder?.stop());
  send.addEventListener("click", async () => {
    if (!recordedFile) return;
    send.disabled = true;
    if (await sendMedia(roomId, recordedFile, elapsed, once.checked)) dialog.close();
    else send.disabled = false;
  });
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    if (!dialog.open || !client?.getRoom(roomId)?.hasEncryptionStateEvent()) { stream.getTracks().forEach((track) => track.stop()); return; }
    activeVoiceStream = stream;
    const format = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find((type) => MediaRecorder.isTypeSupported(type));
    // 32 kbps mono Opus: clear speech, small files.
    const recorder = new MediaRecorder(stream, { ...(format ? { mimeType: format } : {}), audioBitsPerSecond: 32000 });
    activeVoiceRecorder = recorder;
    const chunks: Blob[] = [];
    let bytes = 0;
    recorder.addEventListener("dataavailable", (event) => {
      if (!event.data.size) return;
      chunks.push(event.data);
      bytes += event.data.size;
      if (bytes > maxVoiceBytes && recorder.state === "recording") recorder.stop();
    });
    recorder.addEventListener("stop", () => {
      if (tick) clearInterval(tick);
      if (limit) clearTimeout(limit);
      stream.getTracks().forEach((track) => track.stop());
      activeVoiceRecorder = null;
      activeVoiceStream = null;
      if (discarded || !dialog.open) return;
      stop.hidden = true;
      if (bytes > maxVoiceBytes || bytes === 0) { status.textContent = "Recording is empty or exceeds 20 MB. Try again."; return; }
      const mime = recorder.mimeType || "audio/webm";
      const blob = new Blob(chunks, { type: mime });
      recordedFile = new File([blob], `voice-message.${mime.includes("mp4") ? "m4a" : "webm"}`, { type: mime });
      previewUrl = URL.createObjectURL(blob);
      preview.src = previewUrl;
      preview.hidden = false;
      send.hidden = false;
      status.textContent = "Listen before sending. Only encrypted bytes are uploaded.";
    });
    recorder.start(1000);
    status.textContent = "Recording…";
    const startedAt = Date.now();
    tick = setInterval(() => {
      elapsed = Math.min(60000, Date.now() - startedAt);
      timer.textContent = `${Math.floor(elapsed / 60000)}:${String(Math.floor(elapsed / 1000) % 60).padStart(2, "0")}`;
    }, 250);
    limit = setTimeout(() => { if (recorder.state === "recording") recorder.stop(); }, 60000);
  } catch (error) {
    status.textContent = `Microphone unavailable: ${errorMessage(error)}`;
    stop.hidden = true;
    cleanup();
  }
}

async function loadMediaUrl(eventId: string, media: EncryptedMedia, mime: unknown, picture = false): Promise<string> {
  const limit = picture ? maxPictureBytes : maxMediaBytes;
  const target = client;
  const session = currentSession;
  if (!target || !session) throw new Error("Sign in to view this picture.");
  const cached = mediaUrlFor(eventId);
  if (cached) return cached;
  const url = target.mxcUrlToHttp(media.url, undefined, undefined, undefined, false, true, true);
  if (!url) throw new Error("Invalid media location.");
  const response = await fetch(sameOriginMediaUrl(url, session.baseUrl), { headers: { Authorization: `Bearer ${session.accessToken}` }, redirect: "error" });
  if (!response.ok) throw new Error(`Media download returned ${response.status}.`);
  const advertisedSize = Number(response.headers.get("content-length"));
  if (advertisedSize > limit) throw new Error(`Attachment exceeds the ${limit / 1024 / 1024} MB limit.`);
  if (!response.body) throw new Error("Attachment response has no body.");
  const plaintext = await decryptMedia(response.body, media, limit);
  if (client !== target) throw new Error("Account changed during download.");
  // Sender-chosen MIME: keep it only for inert image/audio/video types.
  const safeMime = typeof mime === "string" && /^(image\/(png|jpeg|gif|webp|avif)|audio\/[\w.+-]+|video\/[\w.+-]+)(;.*)?$/i.test(mime) ? mime : "application/octet-stream";
  const blob = new Blob([plaintext], { type: safeMime });
  const objectUrl = URL.createObjectURL(blob);
  if (picture) pictureUrls.set(eventId, objectUrl);
  else cacheMediaUrl(eventId, objectUrl, blob);
  return objectUrl;
}

/** Saves a loaded attachment, and offers to open it on Android. */
async function saveMedia(eventId: string, media: EncryptedMedia, mime: unknown, name: string): Promise<boolean> {
  try {
    await loadMediaUrl(eventId, media, mime);
    const blob = mediaUrls.get(eventId)?.blob;
    if (!blob) throw new Error("The file is no longer loaded. Try again.");
    const typed = blob.type === "application/octet-stream" && savesWithApp && typeof mime === "string" ? new Blob([blob], { type: mime }) : blob;
    setStatus(`Saving ${name}…`);
    if (!await saveFile(typed, name)) { setStatus("Not saved"); return false; }
    setStatus("File saved");
    if (savesWithApp && await confirmAction("File saved", name, "Open file")) await openSavedFile().catch((error) => setStatus(errorMessage(error)));
    return true;
  } catch (error) { setStatus(`Could not save: ${errorMessage(error)}`); return false; }
}

/** A photo in the chat: it loads when scrolled to, and a tap opens it full screen. */
function photoButton(eventId: string, media: EncryptedMedia, mime: unknown, name: string, save: () => void, bytes: number): HTMLElement {
  const url = mediaUrlFor(eventId);
  const size = photoSizes.get(eventId);
  const button = element("button", size ? "photo-button" : "media-action", size ? "" : "View photo");
  button.type = "button";
  button.ariaLabel = size ? `Open photo ${name}` : "View photo";
  if (size) {
    const picture = element(url ? "img" : "span", "media-image");
    if (picture instanceof HTMLImageElement) { picture.src = url!; picture.alt = name; }
    picture.style.width = `${Math.round(size[0] * Math.min(1, 320 / size[1]))}px`;
    picture.style.aspectRatio = `${size[0]} / ${size[1]}`;
    button.append(picture);
  } else withIcon(button, "image");
  button.addEventListener("click", () => void (async () => {
    try { viewPhoto(eventId, await loadMediaUrl(eventId, media, mime), name, save); }
    catch (error) { setStatus(`Could not open photo: ${errorMessage(error)}`); }
  })());
  if ((url && size) || triedPhotos.has(eventId) || bytes > maxAutomaticPhotoBytes) return button;
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    seen.disconnect();
    if (triedPhotos.has(eventId)) return;
    triedPhotos.add(eventId);
    void (async () => {
      const image = new Image();
      image.src = await loadMediaUrl(eventId, media, mime);
      await image.decode();
      photoSizes.set(eventId, [image.naturalWidth, image.naturalHeight]);
      triedPhotos.delete(eventId);
      const shown = root!.querySelector(`.message[data-event-id="${CSS.escape(eventId)}"] :is(.photo-button, .media-action)`);
      const timeline = shown?.closest<HTMLElement>(".timeline");
      if (!shown || !timeline) return;
      const below = timeline.scrollHeight - timeline.scrollTop;
      shown.replaceWith(photoButton(eventId, media, mime, name, save, bytes));
      timeline.scrollTop = timeline.scrollHeight - below;
    })().catch(() => { /* The button stays, and a tap says what is wrong. */ });
  });
  seen.observe(button);
  return button;
}

/** Shows a photo over the whole screen. */
function viewPhoto(eventId: string, url: string, name: string, save: () => void): void {
  const dialog = recoveryDialog("Photo");
  dialog.classList.add("photo-viewer");
  pinnedMedia.add(eventId);
  const image = element("img");
  image.src = url;
  image.alt = name;
  image.addEventListener("click", () => dialog.classList.toggle("zoomed"));
  const button = element("button", "primary", "Save photo");
  button.type = "button";
  button.addEventListener("click", save);
  dialog.append(image, button);
  dialog.addEventListener("close", () => pinnedMedia.delete(eventId), { once: true });
}

async function openMedia(eventId: string, media: EncryptedMedia, mime: unknown): Promise<void> {
  try {
    setStatus("Loading…");
    await loadMediaUrl(eventId, media, mime);
    setStatus("Attachment ready");
    renderApp();
  } catch (error) {
    setStatus(`Could not open attachment: ${errorMessage(error)}`);
  }
}

async function openOnceMedia(roomId: string, eventId: string, media: EncryptedMedia, mime: unknown, filename: string): Promise<void> {
  if (viewedOnce(eventId) || openingOnce.has(eventId)) return;
  openingOnce.add(eventId);
  try {
    const url = await loadMediaUrl(eventId, media, mime);
    if (viewedOnce(eventId)) return;
    pinnedMedia.add(eventId);
    const dialog = recoveryDialog("View once");
    dialog.append(element("p", "", "This app will hide the attachment after this opening. A recipient can still save or capture it."));
    const consume = () => {
      if (viewedOnce(eventId)) return;
      markViewedOnce(eventId);
      const target = client;
      const room = target?.getRoom(roomId);
      if (target && room?.hasEncryptionStateEvent()) {
        void requireKnownIdentities(target, room).then(() => target.sendMessage(roomId, {
          msgtype: sdk.MsgType.Notice,
          body: "View-once attachment opened",
          [customKey("view_once_receipt")]: eventId,
          [customKey("view_once_proof")]: mediaProof(media),
        } as RoomMessageEventContent)).catch(() => {});
      }
      renderApp();
    };
    if (previewableImage(mime)) {
      const image = element("img", "once-preview");
      image.src = url;
      image.alt = filename;
      dialog.append(image);
      consume();
    } else if (typeof mime === "string" && mime.startsWith("audio/")) {
      const audio = element("audio", "voice-playback");
      audio.src = url;
      audio.controls = true;
      dialog.append(audio);
      consume();
    } else {
      const download = element("button", "media-action", "Save once");
      download.type = "button";
      download.addEventListener("click", async () => {
        download.disabled = true;
        if (await saveMedia(eventId, media, mime, filename)) { consume(); dialog.close(); } else download.disabled = false;
      });
      dialog.append(download);
    }
    const close = element("button", "primary", "Close");
    close.type = "button";
    close.addEventListener("click", () => dialog.close());
    dialog.append(close);
    dialog.addEventListener("close", () => { pinnedMedia.delete(eventId); releaseMedia(eventId); }, { once: true });
  } catch (error) { setStatus(`Could not open once: ${errorMessage(error)}`); }
  finally { openingOnce.delete(eventId); }
}

// Open the room of a tapped alert (cold start, open app, or Android).
let pendingAlertAlias: string | null = null;
/** Android alerts name a room by an alias only this device can match. */
async function openAlertAlias(alias: string, answer = false, at = pendingAlertAt): Promise<void> {
  pendingAlertAlias = alias;
  pendingAlertAt = at;
  pendingAlertAnswer = answer;
  if (!client || !currentSession) return;
  const roomId = await roomForAlias(currentSession.userId, client.getRooms().map((room) => room.roomId), alias);
  if (!roomId) return;
  pendingAlertAlias = null;
  openAlertRoom(roomId, answer);
}
/** When the alert was tapped. */
let pendingAlertAt = Date.now();
let pendingAlertAnswer = new URLSearchParams(location.search).get("answer") === "1";
let pendingAlertRoom: string | null = new URLSearchParams(location.search).get("room");
if (pendingAlertRoom) history.replaceState(null, "", location.pathname);
function openAlertInvite(roomId: string, answer: boolean): void {
  const room = client?.getRoom(roomId);
  if (pendingAlertRoom !== roomId || room?.getMyMembership() !== "invite") return;
  pendingAlertRoom = null;
  activeSection = "notifications";
  renderApp();
  if (answer && isCallRoom(room)) showCallInvite(room, true);
  updateCallOnly(5000);
}

function openAlertRoom(roomId: string, answer = false): void {
  if (!roomId.startsWith("!")) return;
  const room = client?.getRoom(roomId);
  if (!room || room.getMyMembership() !== "join") {
    // Opening the app replays old states, so an invitation counts only if it is still there a moment later.
    if (room?.getMyMembership() === "invite") setTimeout(() => openAlertInvite(roomId, answer), 2500);
    pendingAlertRoom = roomId;
    pendingAlertAnswer = answer;
    return;
  }
  pendingAlertRoom = null;
  if (answer) answerFromAlert(roomId, pendingAlertAt);
  updateCallOnly(5000);
  activeSection = "chats";
  activeRoomId = roomId;
  markRoomRead(roomId);
  renderApp();
  void refreshRoomPresence(roomId);
  void refreshRoomTrust(roomId);
}
/** Lets the website open without a connection. A new version replaces the saved one only when all its files are here. */
async function keepSiteOffline(): Promise<void> {
  if (Capacitor.isNativePlatform() || !("serviceWorker" in navigator)) return;
  await navigator.serviceWorker.register("/push-sw.js");
  await navigator.serviceWorker.ready;
  const files = new Set(performance.getEntriesByType("resource").map((entry) => new URL(entry.name)).filter((url) => url.origin === location.origin && url.pathname.startsWith("/assets/")).map((url) => url.pathname));
  const cache = await caches.open("anomychat-shell");
  for (const file of files) if (!await cache.match(file)) await cache.add(file);
  const page = await fetch("/");
  const needed = (await page.clone().text()).match(/\/assets\/[\w.-]+/g) ?? [];
  // A newer version came out since this page was opened; it is saved at the next start.
  if (!page.ok || !needed.length || !needed.every((file) => files.has(file))) return;
  await cache.put("/", page);
  if (currentSession) for (const old of await cache.keys()) { const path = new URL(old.url).pathname; if (path.startsWith("/assets/") && !files.has(path)) await cache.delete(old); }
}
if (import.meta.env.PROD) window.addEventListener("load", () => setTimeout(() => void keepSiteOffline().catch(() => {}), 3000));
navigator.serviceWorker?.addEventListener("message", (event) => {
  const data = event.data as { type?: string; roomId?: unknown; answer?: unknown } | null;
  if (typeof data?.roomId !== "string") return;
  pendingAlertAt = Date.now();
  if (data.type === "open-room") openAlertRoom(data.roomId, data.answer === true);
  else if (data.type === "decline-call" && ringingCall?.roomId === data.roomId) ringingCall.decline();
});
onNativeAlertAction(({ action, room, at = Date.now() }) => {
  if (action !== "decline") { void openAlertAlias(room, action === "answer", at); return; }
  const userId = currentSession?.userId;
  const ringing = ringingCall;
  if (!ringing) declinedAlert = { alias: room, at };
  if (userId && ringing && (callStarts.get(ringing.call.callId) ?? 0) <= at) void roomForAlias(userId, [ringing.roomId], room).then((roomId) => { if (roomId) ringing.decline(); });
});

let callOnlyTimer: ReturnType<typeof setTimeout> | undefined;
/** Tells Android when the call shows on a locked phone, and when it is over. A joined group call needs a moment to open. */
function updateCallOnly(wait = 0): void {
  if (!isCallOnly()) return;
  clearTimeout(callOnlyTimer);
  const showing = () => openCalls().length > 0 || inGroupCall() || groupRing !== null;
  const waiting = () => Boolean(wantedCall || pendingAlertAlias || pendingAlertRoom);
  if (showing()) showCallOnly(true);
  else if (!waiting()) callOnlyTimer = setTimeout(() => { if (!showing() && !waiting()) showCallOnly(false); }, wait);
}
let shrinkAfterUnlock = false;
onShrink(() => {
  if (!isCallOnly()) return true;
  shrinkAfterUnlock = true;
  unlockChats();
  return false;
});
onCallOnly((on) => {
  if (on) { updateCallOnly(5000); return; }
  if (shrinkAfterUnlock) shrink();
  shrinkAfterUnlock = false;
});

onCallsChanged((calls) => {
  smallCallShown();
  updateCallOnly();
  const active = calls.filter((call) => call.live());
  const front = active.find((call) => !call.held()) ?? active[0];
  if (!front) resetSpeaker();
  showNativeCall(front ? { name: front.name, video: active.some((call) => call.video), held: front.held(), since: front.since() ?? 0 } : null);
});
// Sent by the Android app: a normal phone call started or stopped, or "End" was tapped in the call notification.
window.addEventListener("anomychat-phone", (event) => void phoneCallChanged((event as Event & { busy?: boolean }).busy === true));
window.addEventListener("anomychat-end-call", () => { (openCalls().find((call) => !call.held()) ?? openCalls()[0])?.end(); });
showNativeCall(null);
let hiddenAt = Date.now();
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { hiddenAt = Date.now(); void client?.store.save(true); return; }
  if (client && Date.now() - hiddenAt > 5000) wake();
  if (client && activeSection === "chats" && activeRoomId) { markRoomRead(activeRoomId); renderApp(); }
  void offerUpdate();
  void offerFullScreenCalls();
});
/** Closes the front window, or goes back one screen. False when there is nothing left to close. */
function goBack(): boolean {
  const dialog = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]:not(.small)")].at(-1);
  if (dialog) {
    if (dialog.classList.contains("call-dialog")) dialog.querySelector<HTMLButtonElement>(".call-shrink:not([hidden])")?.click();
    else if (dialog.classList.contains("message-menu")) dialog.close();
    else dialog.querySelector<HTMLButtonElement>(".dialog-close")?.click();
    return true;
  }
  if (activeSection !== "chats") { dropThemePreview(); activeSection = "chats"; activeRoomId = null; }
  else if (activeRoomId) activeRoomId = null;
  else return false;
  renderApp();
  return true;
}
(window as Window & { anomychatBack?: () => boolean }).anomychatBack = goBack;
/** In a browser, one history entry stands for "somewhere inside the app". */
function trackHistory(): void {
  if (!Capacitor.isNativePlatform() && (activeRoomId || activeSection !== "chats") && !history.state?.inside) history.pushState({ inside: true }, "");
}
window.addEventListener("popstate", () => { if (client && goBack()) trackHistory(); });
function wake(): void { if (client?.isInitialSyncComplete()) void syncNow(client); }
// Sent by the Android app when a call alert arrives.
window.addEventListener("anomychat-wake", wake);
window.addEventListener("online", wake);
let lastTick = Date.now();
setInterval(() => {
  // A gap means the computer slept.
  if (Date.now() - lastTick > 20_000) wake();
  lastTick = Date.now();
}, 5000);
window.addEventListener("pagehide", () => leaveGroupCall());

/** This sign-in is running in another tab. */
function showOtherTab(): void {
  opening++;
  endLiveMedia();
  client?.stopClient();
  client = null;
  for (const dialog of document.querySelectorAll("dialog")) { dialog.close(); dialog.remove(); }
  stopRingtone();
  const page = element("main", "login-page");
  const card = element("div", "login-card");
  const here = element("button", "primary", "Use here");
  here.type = "button";
  here.addEventListener("click", useHere);
  card.append(element("h2", "", `${brandName} is open in another tab`), element("p", "muted", "Only one tab can run at a time, so messages stay readable."), here);
  page.append(card);
  root!.replaceChildren(page);
}

/** Shown while the saved sign-in opens. The sign-in stays until the person signs out or the server ends it. */
function renderOpening(session: SavedSession, problem = ""): void {
  const page = element("main", "login-page");
  const card = element("section", problem ? "login-card opening-card" : "opening-logo");
  const logo = element("img", "login-logo") as HTMLImageElement;
  logo.src = brandIcon;
  logo.alt = problem ? "" : `Opening ${brandName}`;
  logo.dataset.brandIcon = "";
  card.append(logo);
  if (problem) {
    const line = element("p", "status", problem);
    line.id = "status";
    card.append(element("h1", "", brandName), line);
  }
  if (problem) {
    const again = element("button", "primary", "Try again");
    again.type = "button";
    again.addEventListener("click", () => location.reload());
    const leave = element("button", "text-button", "Sign out");
    leave.type = "button";
    leave.addEventListener("click", async () => {
      if (!await confirmAction("Sign out of this device?", "You need your password to sign in again, and your recovery key to read older messages.", "Sign out")) return;
      // The saved chats are attached so that they are erased too.
      client ??= sdk.createClient({ store: savedChats(session.cryptoStorePrefix ?? "matrix-js-sdk", () => false), baseUrl: session.baseUrl, accessToken: session.accessToken, userId: session.userId, deviceId: session.deviceId });
      currentSession = session;
      void signOut();
    });
    card.append(again, leave);
  }
  page.append(card);
  document.querySelector("#status")?.remove();
  root!.replaceChildren(page);
}

async function openSaved(session: SavedSession): Promise<void> {
  const mine = ++opening;
  for (let wait = 3000; mine === opening; wait = Math.min(wait * 2, 30_000)) {
    try { await connect(session); return; }
    catch (error) {
      // signOut has already shown why.
      if (mine !== opening) return;
      client?.stopClient();
      client = null;
      currentSession = null;
      const offline = error instanceof ConnectionError;
      renderOpening(session, offline ? "No connection. Trying again…" : `Could not open your chats: ${errorMessage(error)}`);
      if (!offline) return;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

keepLinkFromAddress();
window.addEventListener("hashchange", () => { keepLinkFromAddress(); if (client?.isInitialSyncComplete()) void checkMembershipLinks(client); });
finishPendingWipes();
const saved = loadSession();
if (saved) {
  renderOpening(saved);
  void claimTab(showOtherTab).then((mine) => {
    if (!mine) { showOtherTab(); return; }
    void openSaved(saved);
  });
} else {
  renderLogin();
  setStatus(sessionStorage.getItem(noteKey) || "");
  sessionStorage.removeItem(noteKey);
}
