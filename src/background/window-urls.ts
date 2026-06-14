/** Returns the URL of each tab in `win`, falling back to pendingUrl while loading. */
export function windowTabUrls(win: chrome.windows.Window): string[] {
  return (win.tabs ?? []).map((t) => t.url || t.pendingUrl || '').filter(Boolean);
}
