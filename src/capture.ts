// Screen-capture notices: what each platform can tell us, and how the room words it.
export type CaptureKind = "screenshot" | "blocked" | "shortcut" | "print" | "recording";

const wording: Record<CaptureKind, string> = {
  screenshot: "took a screenshot",
  blocked: "tried to take a screenshot (blocked)",
  shortcut: "may have taken a screenshot",
  print: "tried to print this chat",
  recording: "is recording or sharing their screen",
};

/** Reads a kind from an event or message; anything unknown counts as a plain screenshot. */
export function captureKind(value: unknown): CaptureKind {
  return typeof value === "string" && Object.hasOwn(wording, value) ? value as CaptureKind : "screenshot";
}

export function captureText(kind: CaptureKind): string {
  return wording[kind];
}

type Keys = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "shiftKey">;

/** PrintScreen, Win+Shift+S or Cmd+Shift+3/4/5, when the system lets the page see them. */
export function isCaptureShortcut(event: Keys): boolean {
  if (event.key === "PrintScreen") return true;
  return event.metaKey && event.shiftKey && ["KeyS", "Digit3", "Digit4", "Digit5"].includes(event.code);
}
