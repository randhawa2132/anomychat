// Which camera a call uses, and how your own picture is shown.
import type { MatrixClient } from "matrix-js-sdk";

const back = /back|rear|environment/i;
const front = /front|selfie|user/i;

/** Your own picture is shown like a mirror, except from a back camera. Others always see it the right way round. */
export function shownAsMirror(facing: string | undefined, label: string): boolean {
  return facing ? facing !== "environment" : !back.test(label);
}

/** Android draws a play button on a video that has no picture yet; an empty poster prevents that. */
export function noPlaceholder(video: HTMLVideoElement): void {
  video.poster = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
}

export function mirrorOwn(video: HTMLVideoElement, stream: MediaStream | null | undefined): void {
  const track = stream?.getVideoTracks()[0];
  video.classList.toggle("mirrored", Boolean(track) && shownAsMirror(track!.getSettings().facingMode, track!.label));
}

export function nextCamera<T extends Pick<MediaDeviceInfo, "deviceId" | "label">>(cameras: T[], currentId: string | undefined, mirrored: boolean): T | undefined {
  const others = cameras.filter((camera) => camera.deviceId !== currentId);
  return others.find((camera) => (mirrored ? back : front).test(camera.label)) ?? others[0];
}

async function cameras(): Promise<MediaDeviceInfo[]> {
  return (await navigator.mediaDevices.enumerateDevices()).filter((device) => device.kind === "videoinput" && device.deviceId);
}

/** Switches between the front and back camera during a call. */
async function flipCamera(client: MatrixClient, stream: MediaStream | undefined): Promise<void> {
  const track = stream?.getVideoTracks()[0];
  if (!track) throw new Error("the camera is off");
  const settings = track.getSettings();
  const next = nextCamera(await cameras(), settings.deviceId, shownAsMirror(settings.facingMode, track.label));
  if (!next) throw new Error("no other camera was found");
  await client.getMediaHandler().setVideoInput(next.deviceId);
}

/** The next call starts with the usual camera again. */
export function resetCamera(client: MatrixClient | null | undefined): void {
  client?.getMediaHandler().restoreMediaSettings("", "");
}

/** Wires up the flip button. The returned function shows it when there is a camera to flip. */
export function flipButton(button: HTMLButtonElement, client: () => MatrixClient | null, stream: () => MediaStream | undefined, usable: () => boolean, done: (error?: Error) => void): () => void {
  button.classList.add("call-flip");
  button.hidden = true;
  button.addEventListener("click", async () => {
    const target = client();
    if (!target || !usable()) return;
    button.disabled = true;
    try { await flipCamera(target, stream()); done(); }
    catch (error) { done(error as Error); }
    finally { button.disabled = false; }
  });
  return () => {
    if (!usable() || !stream()?.getVideoTracks().length) { button.hidden = true; return; }
    void cameras().then((found) => { button.hidden = !usable() || found.length < 2; }, () => { button.hidden = true; });
  };
}
