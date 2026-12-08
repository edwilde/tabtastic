// Chrome wiring for tidying: reads live tabs, applies the pure decisions in
// src/lib/tidy.ts, and performs the discards and closes.

import { bindings, ensureHydrated, settings } from './runtime';
import {
  closeIdsOf,
  duplicateIds,
  staleIds,
  summarise,
  withCarriedAges,
  type CarriedAge,
  type TabLite,
  type TidyCategory,
  type TidySummary,
} from '../lib/tidy';
import { PERSIST_RECORDS_KEY, persistedFrom, persistedKey, rematch, type PersistRecord } from '../lib/persist';
import { openedFrom, openedKey, pendingKey } from '../lib/opened';
import type { ReopenTab } from '../lib/messages';
import type { SettingsState } from '../lib/settings';

export const SWEEP_ALARM = 'tidy-sweep';
export const PERSIST_REATTACH_ALARM = 'persist-reattach';
const AGES_KEY = 'tidyCarriedAges';

/**
 * Read the last-used times carried by tabs reopened through Undo
 */
async function carriedAges(): Promise<Record<number, CarriedAge>> {
  const got = await chrome.storage.session.get(AGES_KEY);
  return (got[AGES_KEY] as Record<number, CarriedAge> | undefined) ?? {};
}

/**
 * Rewrite the remembered persisted tabs from the marks on open tabs
 */
export async function saveRecords(): Promise<void> {
  const tabs = (await chrome.tabs.query({})).filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined);
  const marks = persistedFrom(
    await chrome.storage.session.get(tabs.map((t) => persistedKey(t.id))),
    tabs.map((t) => t.id),
  );
  const records: PersistRecord[] = tabs
    .filter((t) => marks[t.id] !== undefined)
    .map((t) => ({ url: t.url || t.pendingUrl || '', index: t.index, persistedAt: marks[t.id] as number }));
  await chrome.storage.local.set({ [PERSIST_RECORDS_KEY]: records });
}

/**
 * Mark a tab persisted so it is never listed or auto-closed, or release it
 */
export async function persistTab(tabId: number, on: boolean): Promise<void> {
  if (on) await chrome.storage.session.set({ [persistedKey(tabId)]: Date.now() });
  else await chrome.storage.session.remove(persistedKey(tabId));
  await saveRecords();
}

/**
 * Re-attach remembered persisted marks to the matching open tabs after a restart
 */
export async function reattachPersisted(): Promise<void> {
  const got = await chrome.storage.local.get(PERSIST_RECORDS_KEY);
  const records = (got[PERSIST_RECORDS_KEY] as PersistRecord[] | undefined) ?? [];
  const tabs = (await chrome.tabs.query({}))
    .filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined)
    .map((t) => ({ id: t.id, url: t.url || t.pendingUrl || '', index: t.index }));
  const set: Record<string, number> = {};
  for (const m of rematch(records, tabs)) set[persistedKey(m.tabId)] = m.record.persistedAt;
  await chrome.storage.session.set(set);
  await saveRecords();
}

/**
 * Read a window's tabs in the shape the tidy rules expect
 */
async function tabsFor(windowId: number): Promise<TabLite[]> {
  const tabs = await chrome.tabs.query({ windowId });
  const withIds = tabs.filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined);
  const opened = openedFrom(
    await chrome.storage.session.get(withIds.map((t) => openedKey(t.id))),
    withIds.map((t) => t.id),
  );
  const marks = persistedFrom(
    await chrome.storage.session.get(withIds.map((t) => persistedKey(t.id))),
    withIds.map((t) => t.id),
  );
  const live = withIds.map((t) => ({
    id: t.id,
    index: t.index,
    url: t.url || t.pendingUrl || '',
    title: t.title ?? '',
    pinned: t.pinned,
    audible: t.audible ?? false,
    active: t.active,
    discarded: t.discarded,
    groupId: t.groupId,
    lastAccessed: t.lastAccessed,
    openedAt: opened[t.id],
    persisted: marks[t.id] !== undefined,
    persistedAt: marks[t.id],
  }));
  return withCarriedAges(live, await carriedAges());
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
  return gone.map((t) => ({
    url: t.url,
    index: t.index,
    lastAccessed: t.lastAccessed,
    openedAt: t.openedAt,
    groupId: t.groupId,
    discarded: t.discarded,
    persisted: t.persisted,
    persistedAt: t.persistedAt,
  }));
}

/**
 * Close the window's duplicates and due-to-close tabs, or only one of those, returning what was closed
 */
export async function tidyWindow(windowId: number, category?: TidyCategory): Promise<ReopenTab[]> {
  const tabs = await tabsFor(windowId);
  const s = await settings.read();
  const summary = summarise(tabs, Date.now(), s, await inScope(windowId, s));
  return closeTabsIn(windowId, closeIdsOf(summary, category), tabs);
}

/**
 * Reopen previously closed tabs in the background at their old positions, groups, ages and sleep state, returning each new tab id in input order
 */
export async function reopenTabs(windowId: number, tabs: ReopenTab[]): Promise<(number | null)[]> {
  const ages = await carriedAges();
  const open = new Set((await chrome.tabs.query({})).map((t) => t.id));
  for (const id of Object.keys(ages)) if (!open.has(Number(id))) delete ages[Number(id)];
  const ids = new Map<ReopenTab, number>();
  for (const t of [...tabs].sort((a, b) => a.index - b.index)) {
    const pending = pendingKey(t.url);
    await chrome.storage.session.set({ [pending]: t.openedAt ?? -1 });
    try {
      const made = await chrome.tabs.create({ windowId, url: t.url, index: t.index, active: false });
      if (made.id === undefined) continue;
      if (t.groupId !== undefined && t.groupId !== -1) {
        await chrome.tabs.group({ groupId: t.groupId, tabIds: made.id }).catch(() => undefined);
      }
      const slept = t.discarded ? await chrome.tabs.discard(made.id).catch(() => undefined) : undefined;
      const id = slept?.id ?? made.id;
      ids.set(t, id);
      const now = (await chrome.tabs.get(id).catch(() => made)).lastAccessed;
      if (t.persisted) await chrome.storage.session.set({ [persistedKey(id)]: t.persistedAt ?? Date.now() });
      if (t.openedAt !== undefined) await chrome.storage.session.set({ [openedKey(id)]: t.openedAt });
      if (t.lastAccessed !== undefined && now !== undefined) ages[id] = { was: t.lastAccessed, at: now };
    } finally {
      await chrome.storage.session.remove(pending);
    }
  }
  await chrome.storage.session.set({ [AGES_KEY]: ages });
  if (tabs.some((t) => t.persisted)) await saveRecords();
  return tabs.map((t) => ids.get(t) ?? null);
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
