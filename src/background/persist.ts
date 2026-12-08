// Chrome wiring for persisted tabs: the record list in chrome.storage.local is
// the source of truth, and each marked tab carries its record key in session storage.

import {
  PERSIST_RECORDS_KEY,
  PERSIST_RESTORE_KEY,
  PERSIST_RESTORE_MS,
  inRestorePeriod,
  addRecord,
  expireAfterRestore,
  persistedKey,
  persistedKeysFrom,
  refreshRecords,
  rematch,
  removeRecord,
  updateRecord,
  type CandidateTab,
  type LiveMark,
  type PersistRecord,
} from '../lib/persist';

export const PERSIST_REATTACH_ALARM = 'persist-reattach';
export const PERSIST_REFRESH_ALARM = 'persist-refresh';

let queue: Promise<unknown> = Promise.resolve();

/**
 * Read, change and write the record list one caller at a time
 */
export function withRecords(fn: (records: PersistRecord[]) => PersistRecord[] | Promise<PersistRecord[]>): Promise<void> {
  const run = queue.catch(() => undefined).then(async () => {
    const got = await chrome.storage.local.get(PERSIST_RECORDS_KEY);
    const records = (got[PERSIST_RECORDS_KEY] as PersistRecord[] | undefined) ?? [];
    await chrome.storage.local.set({ [PERSIST_RECORDS_KEY]: await fn(records) });
  });
  queue = run;
  return run;
}

/**
 * The record key a tab carries, if it is persisted
 */
async function keyOf(tabId: number): Promise<string | undefined> {
  return persistedKeysFrom(await chrome.storage.session.get(persistedKey(tabId)), [tabId])[tabId];
}

/**
 * The URLs of every tab in a window
 */
async function urlsIn(windowId: number): Promise<string[]> {
  return (await chrome.tabs.query({ windowId })).map((t) => t.url || t.pendingUrl || '');
}

/**
 * Read the record key and persisted time of each of these tabs, by tab id
 */
export async function persistedInfo(tabIds: number[]): Promise<Record<number, { key: string; at: number }>> {
  const keys = persistedKeysFrom(await chrome.storage.session.get(tabIds.map(persistedKey)), tabIds);
  const got = await chrome.storage.local.get(PERSIST_RECORDS_KEY);
  const records = (got[PERSIST_RECORDS_KEY] as PersistRecord[] | undefined) ?? [];
  const out: Record<number, { key: string; at: number }> = {};
  for (const [id, key] of Object.entries(keys)) {
    const rec = records.find((r) => r.key === key);
    if (rec) out[Number(id)] = { key, at: rec.persistedAt };
  }
  return out;
}

/**
 * Mark a tab persisted from the given time, reusing a known record key when it has one, and doing nothing if it is already marked
 */
export async function markTab(tabId: number, persistedAt: number, reuseKey?: string): Promise<void> {
  const tab = await chrome.tabs.get(tabId);
  const fingerprint = await urlsIn(tab.windowId);
  await withRecords(async (records) => {
    if (await keyOf(tabId)) return records;
    const key = reuseKey ?? crypto.randomUUID();
    await chrome.storage.session.set({ [persistedKey(tabId)]: key });
    const fresh = {
      url: tab.url || tab.pendingUrl || '',
      index: tab.index,
      persistedAt,
      fingerprint,
      lastSeen: Date.now(),
    };
    if (records.some((r) => r.key === key)) return updateRecord(records, key, fresh);
    return addRecord(records, { key, ...fresh });
  });
}

/**
 * Mark a tab persisted so it is never listed or auto-closed, or release it
 */
export async function persistTab(tabId: number, on: boolean): Promise<void> {
  if (on) {
    await markTab(tabId, Date.now());
    return;
  }
  const key = await keyOf(tabId);
  await chrome.storage.session.remove(persistedKey(tabId));
  if (key) await withRecords((records) => removeRecord(records, key));
}

/**
 * Rewrite URL, index and window fingerprint of every record that has a tab now
 */
export async function refreshAttached(): Promise<void> {
  await withRecords(async (records) => {
    const all = (await chrome.tabs.query({})).filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined);
    const ids = all.map((t) => t.id);
    const marks = persistedKeysFrom(await chrome.storage.session.get(ids.map(persistedKey)), ids);
    const urls = new Map<number, string[]>();
    for (const t of all) urls.set(t.windowId, [...(urls.get(t.windowId) ?? []), t.url || t.pendingUrl || '']);
    const live: LiveMark[] = all
      .filter((t) => marks[t.id] !== undefined)
      .map((t) => ({
        key: marks[t.id] as string,
        url: t.url || t.pendingUrl || '',
        index: t.index,
        windowUrls: urls.get(t.windowId) ?? [],
      }));
    const now = Date.now();
    const until = (await chrome.storage.session.get(PERSIST_RESTORE_KEY))[PERSIST_RESTORE_KEY];
    const refreshed = refreshRecords(records, live, now);
    return expireAfterRestore(refreshed, now, new Set(Object.values(marks)), until);
  });
}

/**
 * Write one persisted tab's remembered URL and index at once
 */
export async function recordTab(tabId: number): Promise<void> {
  const key = await keyOf(tabId);
  if (!key) return;
  const tab = await chrome.tabs.get(tabId).catch(() => undefined);
  if (!tab) return;
  await withRecords((records) =>
    updateRecord(records, key, { url: tab.url || tab.pendingUrl || '', index: tab.index, lastSeen: Date.now() }),
  );
}

/**
 * End a persisted tab's mark when it closes, keeping its record when the whole window is closing
 */
export async function forgetTab(tabId: number, windowClosing: boolean): Promise<void> {
  const key = await keyOf(tabId);
  if (!key) return;
  await chrome.storage.session.remove(persistedKey(tabId));
  if (!windowClosing) await withRecords((records) => removeRecord(records, key));
}

/**
 * Carry a mark over to the tab that replaced another
 */
export async function moveMark(removed: number, added: number): Promise<void> {
  const key = await keyOf(removed);
  if (!key) return;
  await chrome.storage.session.set({ [persistedKey(added)]: key });
  await chrome.storage.session.remove(persistedKey(removed));
}

/**
 * Attach remembered records that have no tab to the matching open tabs, 
 */
export async function reattachPersisted(): Promise<void> {
  await withRecords(async (records) => {
    const all = (await chrome.tabs.query({})).filter((t): t is chrome.tabs.Tab & { id: number } => t.id !== undefined);
    const ids = all.map((t) => t.id);
    const marks = persistedKeysFrom(await chrome.storage.session.get(ids.map(persistedKey)), ids);
    const attached = new Set(Object.values(marks));
    const live = records;
    const urls = new Map<number, string[]>();
    for (const t of all) urls.set(t.windowId, [...(urls.get(t.windowId) ?? []), t.url || t.pendingUrl || '']);
    const candidates: CandidateTab[] = all
      .filter((t) => marks[t.id] === undefined)
      .map((t) => ({ id: t.id, url: t.url || t.pendingUrl || '', index: t.index, windowUrls: urls.get(t.windowId) ?? [] }));
    const matches = rematch(live.filter((r) => !attached.has(r.key)), candidates);
    let next = live;
    const set: Record<string, string> = {};
    for (const m of matches) {
      set[persistedKey(m.tabId)] = m.record.key;
      const tab = candidates.find((c) => c.id === m.tabId);
      next = updateRecord(next, m.record.key, {
        url: m.record.url,
        index: tab?.index ?? m.record.index,
        fingerprint: tab?.windowUrls ?? m.record.fingerprint,
        lastSeen: Date.now(),
      });
    }
    await chrome.storage.session.set(set);
    return next;
  });
}

/**
 * Open the restore period during which unmatched records may re-attach
 */
export async function startRestorePeriod(): Promise<void> {
  await chrome.storage.session.set({ [PERSIST_RESTORE_KEY]: Date.now() + PERSIST_RESTORE_MS });
}

/**
 * Whether the restore period is open
 */
export async function inRestore(): Promise<boolean> {
  return inRestorePeriod(Date.now(), (await chrome.storage.session.get(PERSIST_RESTORE_KEY))[PERSIST_RESTORE_KEY]);
}
