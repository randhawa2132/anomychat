// The menu for one message, and the touch gestures that open it or start a reply.

import { icon, type IconName } from "./icons.ts";

export type MenuItem = { icon: IconName; label: string; run: () => void; danger?: boolean };
export type MenuReaction = { key: string; mine: boolean; run: () => void };

const holdMs = 450;
const swipeToReply = 56;

let touched: HTMLElement | null = null;
let released: () => void = () => {};
/** Redrawing the chat now would lose the touch. */
export function touchingMessage(): boolean { return touched?.isConnected === true; }
export function onMessageReleased(run: () => void): void { released = run; }

export function openMessageMenu(anchor: HTMLElement, reactions: MenuReaction[], items: MenuItem[]): void {
  if (document.querySelector(".message-menu")) return;
  const menu = document.createElement("dialog");
  menu.className = "message-menu";
  menu.ariaLabel = "Message options";
  const openedAt = Date.now();
  const add = (parent: HTMLElement, className: string, label: string, run: () => void): HTMLButtonElement => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    button.addEventListener("click", () => { menu.close(); run(); });
    parent.append(button);
    return button;
  };
  if (reactions.length) {
    const row = document.createElement("div");
    row.className = "message-menu-reactions";
    for (const { key, mine, run } of reactions) add(row, `reaction-option${mine ? " mine" : ""}`, key, run).ariaLabel = `React ${key}`;
    menu.append(row);
  }
  for (const item of items) add(menu, item.danger ? "menu-danger" : "", item.label, item.run).prepend(icon(item.icon));
  // The tap that ends a long press must not close the menu it opened.
  menu.addEventListener("click", (event) => { if (event.target === menu && Date.now() - openedAt > 400) menu.close(); });
  menu.addEventListener("contextmenu", (event) => event.preventDefault());
  menu.addEventListener("close", () => menu.remove());
  document.body.append(menu);
  menu.showModal();
  const box = anchor.getBoundingClientRect();
  const { offsetWidth: width, offsetHeight: height } = menu;
  const own = anchor.classList.contains("own");
  const top = box.bottom + 6 + height < innerHeight ? box.bottom + 6 : box.top - height - 6;
  menu.style.left = `${Math.max(8, Math.min(own ? box.right - width : box.left, innerWidth - width - 8))}px`;
  menu.style.top = `${Math.max(8, Math.min(top, innerHeight - height - 8))}px`;
}

/** Hold or right-click opens the menu; sliding right replies. */
export function addMessageGestures(bubble: HTMLElement, openMenu: () => void, reply?: () => void): void {
  let start: { x: number; y: number } | null = null;
  let hold: ReturnType<typeof setTimeout> | undefined;
  let distance = 0;
  const reset = (): void => {
    clearTimeout(hold);
    start = null;
    distance = 0;
    bubble.classList.remove("swiping", "swiped");
    bubble.style.transform = "";
    if (touched === bubble) { touched = null; released(); }
  };
  bubble.addEventListener("contextmenu", (event) => {
    if ((event.target as Element).closest("a, input, audio") && !start) return;
    event.preventDefault();
    reset();
    openMenu();
  });
  bubble.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" || !event.isPrimary || (event.target as Element).closest("input, audio")) return;
    start = { x: event.clientX, y: event.clientY };
    touched = bubble;
    hold = setTimeout(() => { reset(); openMenu(); }, holdMs);
  });
  bubble.addEventListener("pointermove", (event) => {
    if (!start) return;
    const x = event.clientX - start.x;
    const y = Math.abs(event.clientY - start.y);
    if (Math.abs(x) > 8 || y > 8) clearTimeout(hold);
    if (!reply || (!distance && (x < 12 || x < y * 1.5))) return;
    distance = Math.max(0, Math.min(x, 76));
    bubble.classList.add("swiping");
    bubble.classList.toggle("swiped", distance >= swipeToReply);
    bubble.style.transform = `translateX(${distance}px)`;
  });
  bubble.addEventListener("pointerup", () => {
    const replying = distance >= swipeToReply;
    reset();
    if (replying) reply?.();
  });
  bubble.addEventListener("pointercancel", reset);
}
