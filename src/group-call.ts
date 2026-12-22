// Group voice/video calls (mesh: everyone connects to everyone, fine up to ~6 people).
// Media is WebRTC (DTLS-SRTP, end to end between devices); call setup goes over encrypted to-device messages.
import type { MatrixClient, Room } from "matrix-js-sdk";
import "./call-crypto";
import { GroupCallIntent, GroupCallType, GroupCallEvent, GroupCallState, type GroupCall } from "matrix-js-sdk/lib/webrtc/groupCall";
import type { CallFeed } from "matrix-js-sdk/lib/webrtc/callFeed";

export const maxGroupCallSize = 6;
const callType = "org.matrix.msc3401.call";
const memberType = "org.matrix.msc3401.call.member";
/** Members join and leave freely; only moderators can create or end the room's call. */
export const callEventLevels: Record<string, number> = { [callType]: 50, [memberType]: 0 };

/** Each room keeps one permanent call that members join, so nobody needs the right to start one. */
export function groupCallState() {
  return { type: callType, state_key: crypto.randomUUID(), content: { "m.intent": GroupCallIntent.Room, "m.type": GroupCallType.Video, "io.element.ptt": false, dataChannelsEnabled: false } };
}

let current: GroupCall | null = null;
let joining = false;
let closeCurrent: (() => void) | null = null;

/** Leaves the call and turns the microphone and camera off, for example at sign-out. */
export function leaveGroupCall(): void {
  closeCurrent?.();
}

export function inGroupCall(): boolean {
  return current !== null;
}

/** True when this room has a call someone can join. */
export function groupCallLive(client: MatrixClient, roomId: string): boolean {
  const call = client.getGroupCallForRoom(roomId);
  return Boolean(call && call.participants.size > 0);
}

export function roomAllowsCalls(client: MatrixClient, room: Room, userId: string): boolean {
  const may = (type: string) => room.currentState.maySendStateEvent(type, userId);
  return may(memberType) && Boolean(client.getGroupCallForRoom(room.roomId) || may(callType));
}

/** Sets the call levels in an older room (run by someone allowed to change power levels). */
export async function allowCallsInRoom(client: MatrixClient, room: Room): Promise<boolean> {
  const ownId = client.getUserId();
  const levels = room.currentState.getStateEvents("m.room.power_levels", "")?.getContent();
  if (!ownId || !levels || !room.currentState.maySendStateEvent("m.room.power_levels", ownId)) return false;
  const events = { ...(levels.events || {}), ...callEventLevels };
  if (Object.entries(callEventLevels).some(([type, level]) => levels.events?.[type] !== level)) {
    await client.sendStateEvent(room.roomId, "m.room.power_levels" as never, { ...levels, events } as never, "");
  }
  if (!client.getGroupCallForRoom(room.roomId)) {
    const state = groupCallState();
    await client.sendStateEvent(room.roomId, state.type as never, state.content as never, state.state_key);
  }
  return true;
}

/** Rooms from earlier versions let any member end the call for everyone. */
export function callLevelsOutdated(room: Room): boolean {
  return room.currentState.getStateEvents("m.room.power_levels", "")?.getContent()?.events?.[callType] === 0;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export async function joinGroupCall(client: MatrixClient, room: Room, video: boolean, title: string, nameOf: (userId: string) => string, status: (text: string) => void): Promise<boolean> {
  if (current || joining) { status("Finish the current call first."); return false; }
  if (room.getJoinedMemberCount() > maxGroupCallSize) { status(`Group calls support up to ${maxGroupCallSize} people.`); return false; }
  joining = true;
  let call: GroupCall;
  try {
    await client.waitUntilRoomReadyForGroupCalls(room.roomId);
    call = client.getGroupCallForRoom(room.roomId)
      ?? await client.createGroupCall(room.roomId, GroupCallType.Video, false, GroupCallIntent.Room);
  } finally { joining = false; }
  // Your own choice decides about the camera, not the type stored in the room.
  call.type = video ? GroupCallType.Video : GroupCallType.Voice;
  current = call;
  const dialog = el("dialog", "recovery-dialog call-dialog group-call-dialog");
  const feedback = el("p", "call-feedback", "Joining…");
  const grid = el("div", "group-call-grid");
  const controls = el("div", "call-controls");
  const mic = el("button", "call-control", "Mute");
  const camera = el("button", "call-control", "Camera off");
  const leave = el("button", "hangup-button", "Leave");
  for (const button of [mic, camera, leave]) button.type = "button";
  controls.append(mic, ...(video ? [camera] : []), leave);
  dialog.append(el("h2", "", title), feedback, grid, controls);
  document.body.append(dialog);
  dialog.showModal();

  const tiles = new Map<string, HTMLVideoElement>();
  let closed = false;
  const render = (): void => {
    const feeds: CallFeed[] = call.userMediaFeeds;
    const keep = new Set<string>();
    for (const feed of feeds) {
      const id = `${feed.userId}:${feed.deviceId ?? ""}`;
      keep.add(id);
      let video = tiles.get(id);
      if (!video) {
        video = el("video", "group-call-tile");
        video.autoplay = true;
        video.playsInline = true;
        tiles.set(id, video);
        const tile = el("figure", "group-call-person");
        tile.append(video, el("figcaption", "", feed.isLocal() ? "You" : nameOf(feed.userId)));
        grid.append(tile);
      }
      video.muted = feed.isLocal();
      if (video.srcObject !== feed.stream) video.srcObject = feed.stream;
      video.classList.toggle("no-video", feed.isVideoMuted());
      void video.play().catch(() => {});
    }
    for (const [id, video] of tiles) if (!keep.has(id)) { video.srcObject = null; video.parentElement?.remove(); tiles.delete(id); }
    grid.dataset.count = String(tiles.size);
    const others = call.participants.size - 1;
    if (call.state === GroupCallState.Entered) feedback.textContent = others > 0 ? `${others + 1} in call` : "Waiting for others to join…";
    mic.textContent = call.isMicrophoneMuted() ? "Unmute" : "Mute";
    camera.textContent = call.isLocalVideoMuted() ? "Camera on" : "Camera off";
  };
  const showError = (error: Error): void => { feedback.textContent = `Call error: ${error.message}`; };
  const end = (): void => {
    if (closed) return;
    closed = true;
    call.off(GroupCallEvent.Error, showError);
    call.off(GroupCallEvent.UserMediaFeedsChanged, render);
    call.off(GroupCallEvent.ParticipantsChanged, render);
    call.off(GroupCallEvent.LocalMuteStateChanged, render);
    call.off(GroupCallEvent.GroupCallStateChanged, render);
    if (call.state === GroupCallState.Entered) call.leave();
    for (const video of tiles.values()) video.srcObject = null;
    if (current === call) { current = null; closeCurrent = null; }
    dialog.remove();
  };
  closeCurrent = end;
  call.on(GroupCallEvent.UserMediaFeedsChanged, render);
  call.on(GroupCallEvent.ParticipantsChanged, render);
  call.on(GroupCallEvent.LocalMuteStateChanged, render);
  call.on(GroupCallEvent.GroupCallStateChanged, render);
  call.on(GroupCallEvent.Error, showError);
  mic.addEventListener("click", () => void call.setMicrophoneMuted(!call.isMicrophoneMuted()));
  camera.addEventListener("click", () => void call.setLocalVideoMuted(!call.isLocalVideoMuted()));
  leave.addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", end, { once: true });
  try {
    await call.enter();
    // Closed while joining: leave, or the microphone stays live with no window.
    if (closed) { call.leave(); return false; }
    render();
    return true;
  } catch (error) {
    feedback.textContent = `Could not join: ${error instanceof Error ? error.message : String(error)}`;
    if (current === call) current = null;
    return false;
  }
}
