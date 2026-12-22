// After a phone sleeps, a waiting sync request can hang on a dead connection for almost two minutes.
import type { MatrixClient } from "matrix-js-sdk";

let waiting: AbortController | null = null;

/** Fetch for the Matrix client that lets a waiting sync be restarted. */
export const syncFetch: typeof fetch = async (resource, options) => {
  const url = String(resource instanceof Request ? resource.url : resource);
  // Leaving a group call still reaches the server while the page closes.
  if (url.includes("call.member")) return fetch(resource, { ...options, keepalive: true });
  if (!url.includes("/sync?")) return fetch(resource, options);
  const mine = new AbortController();
  const outer = options?.signal;
  const stop = () => mine.abort(outer?.reason);
  if (outer?.aborted) stop();
  outer?.addEventListener("abort", stop);
  waiting = mine;
  try { return await fetch(resource, { ...options, signal: mine.signal }); }
  finally {
    outer?.removeEventListener("abort", stop);
    if (waiting === mine) waiting = null;
  }
};

/** Asks the server for news now instead of when the old request times out. */
export async function syncNow(client: MatrixClient): Promise<void> {
  waiting?.abort(new Error("Restarted after sleep"));
  for (let tries = 0; tries < 20 && !client.retryImmediately(); tries++) {
    if (waiting && tries > 2) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
