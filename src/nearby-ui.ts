// The Emergency mode card in Settings, and how nearby messages look in a chat.
import { withIcon } from "./icons";
import { nearbyAvailable, nearbyOn, nearbyPeers, onNearbyPeers, setNearby, testNearby } from "./nearby";
import { nearbyIn } from "./nearby-log";

// The same helper as in main.ts, which cannot be imported from here.
function element<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", content = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.textContent = content;
  return node;
}

function help(title: string, lines: string[], numbered = false): HTMLElement {
  const fold = element("details", "nearby-help");
  const list = element(numbered ? "ol" : "ul");
  list.append(...lines.map((line) => element("li", "", line)));
  fold.append(element("summary", "", title), list);
  return fold;
}

export function nearbyCard(): HTMLElement {
  const card = element("section", "settings-card");
  card.append(withIcon(element("h2", "", "Emergency mode"), "users-three"), element("p", "", "Text people close by when there is no internet. Phones pass the messages along over Bluetooth."));
  if (!nearbyAvailable) card.append(element("p", "setting-feedback", "This needs the Android app. A website cannot reach nearby phones."));
  else {
    const row = element("label", "switch-row");
    const box = element("input");
    box.type = "checkbox";
    box.role = "switch";
    box.checked = nearbyOn();
    row.append(element("span", "", "Nearby phones"), box);
    const state = element("p", "setting-feedback");
    state.role = "status";
    const count = () => { const peers = nearbyPeers(); return !nearbyOn() ? "Off." : peers === null ? "On, but Bluetooth is off. Turn it on to reach phones close by." : peers ? `On. ${peers} ${peers === 1 ? "phone" : "phones"} close by.` : "On. Looking for phones close by."; };
    state.textContent = count();
    onNearbyPeers(() => { if (state.isConnected) state.textContent = count(); });
    const test = element("button", "text-button", "Test it");
    test.type = "button";
    const run = (control: HTMLInputElement | HTMLButtonElement, work: Promise<string>) => {
      control.disabled = true;
      void work.catch((error: Error) => error.message).then((message) => { control.disabled = false; box.checked = nearbyOn(); state.textContent = message; });
    };
    box.addEventListener("change", () => run(box, setNearby(box.checked).then(count)));
    test.addEventListener("click", () => run(test, testNearby()));
    card.append(row, state, test);
  }
  card.append(
    help("How it works", [
      "While you have internet, the app gives each of your chats a spare key. So turn this on before you need it.",
      "With no internet, your message goes over Bluetooth to phones close by that also have this on. They pass it on, up to 7 phones in a row, and cannot read it.",
      "It shows in the same chat with a small Nearby mark. When the internet is back, it is sent to the chat the normal way, once.",
      "Text only, up to 500 characters. No calls, photos or files.",
    ]),
    help("Set it up", [
      "Turn on Bluetooth.",
      "Turn on Nearby phones here and allow nearby devices when the phone asks.",
      "Ask the people you chat with to do the same while everyone still has internet.",
      "Leave the app open in the background. A notification shows while this is on.",
      "Tap Test it with a friend's phone beside you.",
    ], true),
    help("Good to know", [
      "Messages stay encrypted from your phone to theirs, but less strongly than in a normal chat: someone who gets a chat's spare key from an unlocked phone can read the nearby messages sent with it. Each person gets a new key after someone leaves the chat, the next time they have internet.",
      "People close by can tell that a phone is using this. They cannot see who you are or what you write.",
      "It uses more battery. The app looks for phones less often when the battery is low.",
    ]),
  );
  return card;
}

/** Messages in this chat since `after` that came or went through nearby phones. `name` gives null for someone whose messages are hidden. */
export function nearbyBubbles(roomId: string, ownId: string, after: number, name: (userId: string) => string | null): HTMLElement[] {
  return nearbyIn(roomId).flatMap((item) => {
    if (item.at <= after) return [];
    const own = item.sender === ownId;
    const who = own ? "" : name(item.sender);
    if (who === null) return [];
    const bubble = element("article", `message${own ? " own" : ""}`);
    if (who) bubble.append(element("small", "sender", who));
    const meta = element("div", "message-meta");
    const mark = withIcon(element("span", "nearby-mark", "Nearby"), "users-three");
    mark.title = own ? "Sent through nearby phones. It goes to the chat when the internet is back." : "Came through nearby phones, not the internet.";
    meta.append(mark, element("time", "", new Date(item.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })));
    bubble.append(element("p", "", item.text), meta);
    return [bubble];
  });
}
