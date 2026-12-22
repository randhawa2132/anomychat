// Two tabs of one sign-in would write the same encryption keys, so only one tab runs at a time.
const name = "anomychat-session";
const takeKey = "anomychat-use-here";

/** True once this tab may run. `lost` is called if another tab takes over. A new sign-in always takes over. */
export function claimTab(lost: () => void, newSignIn = false): Promise<boolean> {
  if (!navigator.locks) return Promise.resolve(true);
  const steal = newSignIn || sessionStorage.getItem(takeKey) === "1";
  sessionStorage.removeItem(takeKey);
  return new Promise((resolve) => {
    let mine = false;
    const giveUp = new AbortController();
    // A page being reloaded needs a moment to let go.
    const timer = setTimeout(() => giveUp.abort(), 1500);
    navigator.locks.request(name, steal ? { steal } : { signal: giveUp.signal }, () => {
      clearTimeout(timer);
      mine = true;
      resolve(true);
      return new Promise<never>(() => {});
    }).catch(() => { if (mine) lost(); else resolve(false); });
  });
}

export function useHere(): void {
  sessionStorage.setItem(takeKey, "1");
  location.reload();
}
