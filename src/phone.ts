// Android only: the app lock and the loudspeaker.
import { Capacitor, registerPlugin } from "@capacitor/core";

type LockState = { on: boolean; available: boolean };
const Phone = registerPlugin<{
  lockState(): Promise<LockState>;
  setLock(options: { on: boolean }): Promise<LockState>;
  speakerState(): Promise<{ on: boolean; choice: boolean }>;
  setSpeaker(options: { on: boolean }): Promise<{ on: boolean }>;
  resetSpeaker(): Promise<void>;
}>("Phone");

export const onAndroid = Capacitor.getPlatform() === "android";
export const lockState = (): Promise<LockState> => Phone.lockState();
export const setLock = (on: boolean): Promise<LockState> => Phone.setLock({ on });

/** Shows whether the loudspeaker is on, and switches it when the button is tapped. Hidden when there is only one output. */
export function speakerButton(button: HTMLButtonElement, show: (on: boolean) => void, failed: (error: Error) => void): void {
  button.hidden = true;
  if (!onAndroid) return;
  let on = false;
  const update = (state: { on: boolean }) => { on = state.on; show(on); };
  // The phone picks the sound output a moment after a call starts.
  setTimeout(() => void Phone.speakerState().then((state) => { button.hidden = !state.choice; update(state); }, () => {}), 1500);
  button.addEventListener("click", () => void Phone.setSpeaker({ on: !on }).then(update, failed));
}

export function resetSpeaker(): void {
  if (onAndroid) void Phone.resetSpeaker().catch(() => {});
}
