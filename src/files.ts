// Saving received files. The Android web view cannot download, so the app writes them itself.
import { Capacitor, registerPlugin } from "@capacitor/core";

const Files = registerPlugin<{
  create(options: { name: string; mime: string }): Promise<{ created: boolean }>;
  write(options: { data: string }): Promise<void>;
  finish(options: { keep: boolean }): Promise<void>;
  open(): Promise<void>;
}>("Files");

const chunkBytes = 768 * 1024;

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("Could not read the file."));
    reader.readAsDataURL(blob);
  });
}

export const savesWithApp = Capacitor.getPlatform() === "android";

let saving = false;

/** Saves where the user chooses. False when they cancel. */
export async function saveFile(blob: Blob, name: string): Promise<boolean> {
  if (!savesWithApp) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
    return true;
  }
  // The app writes one file at a time.
  if (saving) throw new Error("Another file is still being saved.");
  saving = true;
  try { return await saveOnAndroid(blob, name); } finally { saving = false; }
}

async function saveOnAndroid(blob: Blob, name: string): Promise<boolean> {
  if (!(await Files.create({ name, mime: blob.type || "application/octet-stream" })).created) return false;
  try {
    for (let at = 0; at < blob.size; at += chunkBytes) await Files.write({ data: await toBase64(blob.slice(at, at + chunkBytes)) });
  } catch (error) { await Files.finish({ keep: false }).catch(() => {}); throw error; }
  await Files.finish({ keep: true });
  return true;
}

/** Opens the file saved last in the phone's own app for it. */
export const openSavedFile = (): Promise<void> => Files.open();
