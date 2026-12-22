// App updates for Android, offered by the user's own server.
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { nativePushAvailable } from "./native-notifications";

const Updates = registerPlugin<{
  check(options: { url: string }): Promise<{ current: string; version?: string }>;
  install(options: { url: string }): Promise<void>;
  addListener(event: "progress", listener: (progress: { percent: number }) => void): Promise<PluginListenerHandle>;
}>("Updates");

const laterKey = "anomychat-update-later-v1";
const day = 24 * 60 * 60 * 1000;

export type AppUpdate = { current: string; version?: string };

export function updatesAvailable(): boolean { return nativePushAvailable(); }

export function checkForUpdate(server: string): Promise<AppUpdate> {
  return Updates.check({ url: new URL("/app/android.json", server).toString() });
}

export async function installUpdate(server: string, onProgress: (percent: number) => void): Promise<void> {
  const listener = await Updates.addListener("progress", ({ percent }) => onProgress(percent));
  try { await Updates.install({ url: new URL("/app/anomychat.apk", server).toString() }); }
  finally { await listener.remove(); }
}

/** "Later" hides one version for a day. */
export function askLater(version: string): void {
  localStorage.setItem(laterKey, JSON.stringify({ version, until: Date.now() + day }));
}

export function shouldAsk(version: string): boolean {
  try {
    const later = JSON.parse(localStorage.getItem(laterKey) || "null") as { version?: string; until?: number } | null;
    return later?.version !== version || !(Number(later.until) > Date.now());
  } catch { return true; }
}
