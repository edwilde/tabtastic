// Chrome wiring for tidying: reads live tabs, applies the pure decisions in
// src/lib/tidy.ts, and performs the discards and closes.

import { bindings, ensureHydrated, settings } from './runtime';
import { duplicateIds, staleIds, summarise, type TabLite, type TidySummary } from '../lib/tidy';
import type { ReopenTab } from '../lib/messages';
import type { SettingsState } from '../lib/settings';

export const SWEEP_ALARM = 'tidy-sweep';

/**
 * Read a window's tabs in the shape the tidy rules expect
 */
async function tabsFor(windowId: number): Promise<TabLite[]> {
  const tabs = await chrome.tabs.query({ windowId });
  return tabs
    .filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined)
    .map((t) => ({
      id: t.id,
      index: t.index,
      url: t.url ?? t.pendingUrl ?? '',
      title: t.title ?? '',
      pinned: t.pinned,
      audible: t.audible ?? false,
      active: t.active,
      discarded: t.discarded,
      groupId: t.groupId,
      lastAccessed: t.lastAccessed,
    }));
}

/**
 * Whether stale tidying applies to this window under the scope setting
 */
async function inScope(windowId: number, s: SettingsState): Promise<boolean> {
  if (s.staleScope === 'all') return true;
  await ensureHydrated();
  return bindings.projectIdFor(windowId) !== undefined;
}

/**
 * Summarise a window for the popup gauge
 */
export async function windowSummary(windowId: number): Promise<TidySummary> {
  const s = await settings.read();
  return summarise(await tabsFor(windowId), Date.now(), s, await inScope(windowId, s));
}

/**
 * Close the given tabs if they are in the window, returning what was closed
 */
export async function closeTabsIn(windowId: number, tabIds: number[], tabs?: TabLite[]): Promise<ReopenTab[]> {
  const ids = new Set(tabIds);
  const gone = (tabs ?? (await tabsFor(windowId))).filter((t) => ids.has(t.id));
  if (gone.length) await chrome.tabs.remove(gone.map((t) => t.id));
  return gone.map((t) => ({ url: t.url, index: t.index }));
}

/**
 * Close the window's duplicates and due-to-close tabs, returning what was closed
 */
export async function tidyWindow(windowId: number): Promise<ReopenTab[]> {
  const tabs = await tabsFor(windowId);
  const s = await settings.read();
  const { closeIds } = summarise(tabs, Date.now(), s, await inScope(windowId, s));
  return closeTabsIn(windowId, closeIds, tabs);
}

/**
 * Reopen previously closed tabs in the background at their old positions
 */
export async function reopenTabs(windowId: number, tabs: ReopenTab[]): Promise<void> {
  for (const t of [...tabs].sort((a, b) => a.index - b.index)) {
    await chrome.tabs.create({ windowId, url: t.url, index: t.index, active: false });
  }
}

/**
 * Sleep and close stale tabs, and close duplicates when set to, across normal windows
 */
export async function sweep(): Promise<void> {
  const s = await settings.read();
  const sweepDuplicates = s.duplicateMode === 'sweep';
  if (!s.staleSleepEnabled && !s.staleCloseEnabled && !sweepDuplicates) return;
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  const now = Date.now();
  for (const w of windows) {
    if (w.id === undefined || w.incognito) continue;
    if (!(await inScope(w.id, s))) continue;
    const tabs = await tabsFor(w.id);
    const toClose = new Set<number>(sweepDuplicates ? duplicateIds(tabs) : []);
    const stale = staleIds(tabs, now, s);
    stale.close.forEach((id) => toClose.add(id));
    for (const id of stale.sleep) {
      if (!toClose.has(id)) await chrome.tabs.discard(id).catch(() => undefined);
    }
    if (toClose.size) await chrome.tabs.remove([...toClose]).catch(() => undefined);
  }
}
