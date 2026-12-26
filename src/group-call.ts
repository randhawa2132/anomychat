// Group voice/video calls (mesh: everyone connects to everyone, fine up to ~6 people).
// Media is WebRTC (DTLS-SRTP, end to end between devices); call setup goes over encrypted to-device messages.
import type { MatrixClient, Room } from "matrix-js-sdk";
import "./call-crypto";
import { callControl, updateCallControl } from "./icons.ts";
import { flipButton, mirrorOwn, noPlaceholder, resetCamera } from "./camera.ts";
import { canShrink, openCallWindow } from "./call-window.ts";
import { speakerButton } from "./phone.ts";
import { addCall, callConnected, callTime, openCalls, otherCall, removeCall, setHold, swapCalls, type LiveCall } from "./calls.ts";
import { GroupCallIntent, GroupCallType, GroupCallEvent, GroupCallState, type GroupCall } from "matrix-js-sdk/lib/webrtc/groupCall";
import type { CallFeed } from "matrix-js-sdk/lib/webrtc/callFeed";

export { GroupCallEvent };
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

export function joiningGroupCall(): boolean {
  return joining;
}

/** Who is in this room's call now. */
export function groupCallPeople(client: MatrixClient, roomId: string): string[] {
  return [...client.getGroupCallForRoom(roomId)?.participants.keys() ?? []].map((member) => member.userId);
}

/** Whoever joined the room's call first, if that was within the last moments. */
export function groupCallStartedBy(client: MatrixClient, room: Room, withinMs: number): string | null {
  for (const userId of groupCallPeople(client, room.roomId)) {
    const joined = room.currentState.getStateEvents(memberType, userId);
    if (joined && Date.now() - joined.localTimestamp < withinMs) return userId;
  }
  return null;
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

export async function joinGroupCall(client: MatrixClient, room: Room, video: boolean, title: string, nameOf: (userId: string) => string, status: (text: string) => void, onLeftAlone: () => void): Promise<boolean> {
  if (current || joining || openCalls().length) { status("Finish the current call first."); return false; }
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
  const mic = callControl("Mute", "microphone");
  const camera = callControl("Camera off", "video-camera", "call-control", "Video");
  const leave = callControl("Leave", "phone-disconnect-fill", "hangup-button");
  const hold = callControl("Hold", "pause-fill");
  const swap = callControl("Swap", "arrows-left-right");
  const speaker = callControl("Speaker on", "speaker-simple-high", "call-control", "Speaker");
  speakerButton(speaker, (on) => { updateCallControl(speaker, on ? "Speaker off" : "Speaker on", "speaker-simple-high", "Speaker"); speaker.classList.toggle("on", on); }, (error) => showError(error));
  controls.append(mic, speaker, ...(video ? [camera] : []), hold, swap, leave);
  const flip = callControl("Flip camera", "camera-rotate", "call-control", "Flip");
  const showFlip = flipButton(flip, () => client, () => call.localCallFeed?.stream, () => video && !held && !call.isLocalVideoMuted() && !closed, (stream) => call.updateLocalUsermediaStream(stream), (error) => { render(); if (error) showError(error); });
  const stage = el("div", "group-call-stage");
  stage.append(grid, flip);
  const timer = el("p", "call-timer");
  dialog.append(el("h2", "", title), feedback, timer, stage, controls);
  canShrink(dialog);
  document.body.append(dialog);
  dialog.showModal();

  const tiles = new Map<string, HTMLVideoElement>();
  let closed = false;
  let joinedAt: number | null = null;
  let metAnyone = false;
  let held = false;
  let before = { mic: false, camera: false };
  // Group calls have no hold signal, so holding turns everything off here and the others see you muted.
  const setHeld = async (on: boolean): Promise<void> => {
    if (held === on || closed || joinedAt === null) return;
    if (on) before = { mic: !call.isMicrophoneMuted(), camera: !call.isLocalVideoMuted() };
    // A phone call can take the microphone or camera away for good.
    if (!on && call.localCallFeed?.stream.getTracks().some((track) => track.readyState === "ended")) await client.getMediaHandler().updateLocalUsermediaStreams();
    if (before.mic && !await call.setMicrophoneMuted(on)) throw new Error("the microphone did not respond");
    if (before.camera && !await call.setLocalVideoMuted(on)) {
      // A failed hold keeps the microphone off: a phone call may be going on.
      if (before.mic && !on) await call.setMicrophoneMuted(true);
      render();
      throw new Error("the camera did not respond");
    }
    held = on;
    render();
  };
  const view: LiveCall = {
    name: title, roomId: room.roomId, video,
    since: () => joinedAt,
    live: () => joinedAt !== null,
    held: () => held,
    hold: setHeld,
    raise: () => { if (dialog.isConnected && otherCall(view)) openCallWindow(dialog); },
    end: () => end(),
    refresh: () => render(),
  };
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
        noPlaceholder(video);
        tiles.set(id, video);
        const tile = el("figure", "group-call-person");
        tile.append(video, el("figcaption", "", feed.isLocal() ? "You" : nameOf(feed.userId)));
        grid.append(tile);
      }
      video.muted = held || feed.isLocal();
      if (video.srcObject !== feed.stream) video.srcObject = feed.stream;
      video.classList.toggle("no-video", feed.isVideoMuted());
      if (feed.isLocal()) mirrorOwn(video, feed.stream);
      void video.play().catch(() => {});
    }
    for (const [id, video] of tiles) if (!keep.has(id)) { video.srcObject = null; video.parentElement?.remove(); tiles.delete(id); }
    grid.dataset.count = String(tiles.size);
    showFlip();
    const others = call.participants.size - 1;
    if (others > 0) metAnyone = true;
    const other = otherCall(view);
    hold.hidden = joinedAt === null;
    swap.hidden = other?.since() == null;
    updateCallControl(hold, held ? "Resume" : "Hold", held ? "play-fill" : "pause-fill");
    mic.disabled = camera.disabled = held;
    dialog.classList.toggle("on-hold", held);
    timer.textContent = joinedAt === null ? "" : callTime(Date.now() - joinedAt);
    if (held) feedback.textContent = "On hold";
    else if (call.state === GroupCallState.Entered) feedback.textContent = others > 0 ? `${others + 1} in call` : "Waiting for others to join…";
    const muted = call.isMicrophoneMuted();
    updateCallControl(mic, muted ? "Unmute" : "Mute", muted ? "microphone-slash" : "microphone");
    const dark = call.isLocalVideoMuted();
    updateCallControl(camera, dark ? "Camera on" : "Camera off", dark ? "video-camera-slash" : "video-camera", "Video");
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
    clearInterval(tick);
    if (current === call) { current = null; closeCurrent = null; }
    dialog.close();
    dialog.remove();
    removeCall(view);
    if (!openCalls().length) resetCamera(client);
    if (joinedAt !== null) status(`Call ended · ${callTime(Date.now() - joinedAt)}`);
    if (joinedAt !== null && !metAnyone) onLeftAlone();
  };
  const tick = setInterval(() => { if (joinedAt !== null) timer.textContent = callTime(Date.now() - joinedAt); }, 1000);
  closeCurrent = end;
  addCall(view);
  hold.addEventListener("click", () => void setHold(view, !held).catch(showError));
  swap.addEventListener("click", () => void swapCalls(view).catch(showError));
  call.on(GroupCallEvent.UserMediaFeedsChanged, render);
  call.on(GroupCallEvent.ParticipantsChanged, render);
  call.on(GroupCallEvent.LocalMuteStateChanged, render);
  call.on(GroupCallEvent.GroupCallStateChanged, render);
  call.on(GroupCallEvent.Error, showError);
  mic.addEventListener("click", () => void call.setMicrophoneMuted(!call.isMicrophoneMuted()));
  camera.addEventListener("click", () => void call.setLocalVideoMuted(!call.isLocalVideoMuted()));
  leave.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => event.preventDefault());
  dialog.addEventListener("close", () => { if (!dialog.open) end(); });
  try {
    await call.enter();
    // Closed while joining: leave, or the microphone stays live with no window.
    if (closed) { call.leave(); return false; }
    joinedAt = Date.now();
    render();
    callConnected();
    return true;
  } catch (error) {
    feedback.textContent = `Could not join: ${error instanceof Error ? error.message : String(error)}`;
    removeCall(view);
    return false;
  }
}
