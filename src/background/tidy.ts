// Chrome wiring for tidying: reads live tabs, applies the pure decisions in
// src/lib/tidy.ts, and performs the discards and closes.

import { bindings, browser, ensureHydrated, settings, storage } from './runtime';
import { captureSnapshot } from '../lib/capture';
import { safetyLabel, safetyWindows } from '../lib/safety';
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
import { inRestore, markTab, persistedInfo, reattachPersisted } from './persist';
import { openedFrom, openedKey, pendingKey } from '../lib/opened';
import type { ReopenTab } from '../lib/messages';
import type { SettingsState } from '../lib/settings';

export const SWEEP_ALARM = 'tidy-sweep';
const AGES_KEY = 'tidyCarriedAges';

/**
 * Read the last-used times carried by tabs reopened through Undo
 */
async function carriedAges(): Promise<Record<number, CarriedAge>> {
  const got = await chrome.storage.session.get(AGES_KEY);
  return (got[AGES_KEY] as Record<number, CarriedAge> | undefined) ?? {};
}

/**
 * Read a window's tabs in the shape the tidy rules expect
 */
async function tabsFor(windowId: number): Promise<TabLite[]> {
  if (await inRestore()) await reattachPersisted();
  const tabs = await chrome.tabs.query({ windowId });
  const withIds = tabs.filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined);
  const opened = openedFrom(
    await chrome.storage.session.get(withIds.map((t) => openedKey(t.id))),
    withIds.map((t) => t.id),
  );
  const marks = await persistedInfo(withIds.map((t) => t.id));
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
    persistedAt: marks[t.id]?.at,
    persistKey: marks[t.id]?.key,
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
    persistKey: t.persistKey,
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
      if (t.persisted) await markTab(id, t.persistedAt ?? Date.now(), t.persistKey);
      if (t.openedAt !== undefined) await chrome.storage.session.set({ [openedKey(id)]: t.openedAt });
      if (t.lastAccessed !== undefined && now !== undefined) ages[id] = { was: t.lastAccessed, at: now };
    } finally {
      await chrome.storage.session.remove(pending);
    }
  }
  await chrome.storage.session.set({ [AGES_KEY]: ages });
  return tabs.map((t) => ids.get(t) ?? null);
}

/**
 * Sleep and close stale tabs, and close duplicates when set to, across normal windows
 */
export async function sweep(): Promise<void> {
  if (await inRestore()) return;
  const s = await settings.read();
  const sweepDuplicates = s.duplicateMode === 'sweep';
  if (!s.staleSleepEnabled && !s.staleCloseEnabled && !sweepDuplicates) return;
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  const now = Date.now();
  const plans: { windowId: number; close: number[]; sleep: number[] }[] = [];
  for (const w of windows) {
    if (w.id === undefined || w.incognito) continue;
    if (!(await inScope(w.id, s))) continue;
    const tabs = await tabsFor(w.id);
    const toClose = new Set<number>(sweepDuplicates ? duplicateIds(tabs) : []);
    const stale = staleIds(tabs, now, s);
    stale.close.forEach((id) => toClose.add(id));
    plans.push({ windowId: w.id, close: [...toClose], sleep: stale.sleep.filter((id) => !toClose.has(id)) });
  }
  const guard = new Set(safetyWindows(plans.map((p) => ({ windowId: p.windowId, closing: p.close.length }))));
  for (const p of plans) {
    for (const id of p.sleep) await chrome.tabs.discard(id).catch(() => undefined);
    if (!p.close.length) continue;
    if (guard.has(p.windowId) && !(await snapshotBeforeClose(p.windowId, p.close.length))) continue;
    await chrome.tabs.remove(p.close).catch(() => undefined);
  }
}

/**
 * Save a named snapshot of a project window before the sweep closes tabs in it, returning false if it could not be saved
 */
async function snapshotBeforeClose(windowId: number, closing: number): Promise<boolean> {
  await ensureHydrated();
  const projectId = bindings.projectIdFor(windowId);
  if (projectId === undefined) return true;
  try {
    const project = await storage.getProject(projectId);
    if (!project) return true;
    const snap = await captureSnapshot(browser, windowId, () => crypto.randomUUID(), () => Date.now());
    project.named.unshift({ ...snap, label: safetyLabel(closing) });
    await storage.upsertProject(project);
    return true;
  } catch {
    return false;
  }
}
