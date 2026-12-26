// A call can shrink to a bar so chats stay usable.
import { icon } from "./icons.ts";

export function smallCallShown(): void {
  const count = document.querySelectorAll(".call-dialog.small[open]").length;
  document.body.classList.toggle("has-small-call", count > 0);
  document.body.classList.toggle("has-two-small-calls", count > 1);
}

/** Shows the call over everything again. Its close event checks `open`, so the call goes on. */
export function openCallWindow(dialog: HTMLDialogElement): void {
  dialog.classList.remove("small");
  if (dialog.open) dialog.close();
  dialog.showModal();
  smallCallShown();
}

let mayShrink = () => true;
/** Asked before the chats behind a call are shown. */
export function onShrink(allowed: () => boolean): void { mayShrink = allowed; }

export function shrink(): void {
  if (!mayShrink()) return;
  for (const dialog of document.querySelectorAll<HTMLDialogElement>(".call-dialog[open]:not(.small)")) {
    dialog.close();
    dialog.classList.add("small");
    dialog.show();
  }
  smallCallShown();
}

/** Adds the button that shrinks the call. Tapping the bar opens it again. */
export function canShrink(dialog: HTMLDialogElement): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "call-shrink";
  button.ariaLabel = button.title = "Back to chats";
  button.append(icon("caret-down"));
  button.addEventListener("click", (event) => { event.stopPropagation(); shrink(); });
  const expand = document.createElement("button");
  expand.type = "button";
  expand.className = "call-expand";
  expand.ariaLabel = "Open the call";
  expand.addEventListener("click", () => openCallWindow(dialog));
  dialog.prepend(button, expand);
  return button;
}
