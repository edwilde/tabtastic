import { URL_MATCH_MIN_SHARED, URL_MATCH_THRESHOLD, scoreUrlSets } from './match';

export const PERSIST_RECORDS_KEY = 'persistedTabs';
export const PERSIST_EXPIRY_MS = 14 * 86_400_000;
export const PERSIST_RESTORE_KEY = 'persistRestoreUntil';
export const PERSIST_RESTORE_MS = 5 * 60_000;

/** What is remembered of a persisted tab so it can be found again after a restart */
export interface PersistRecord {
  key: string;
  url: string;
  index: number;
  persistedAt: number;
  /** The URLs open in the tab's window when the record was last written */
  fingerprint: string[];
  lastSeen: number;
}

/** An open tab with the URLs of every tab in its window */
export interface CandidateTab {
  id: number;
  url: string;
  index: number;
  windowUrls: string[];
}

/**
 * The session-storage key holding the record key of a persisted tab
 */
export function persistedKey(tabId: number): string {
  return `persisted:${tabId}`;
}

/**
 * Pick the record keys for the given tab ids out of a session-storage read
 */
export function persistedKeysFrom(store: Record<string, unknown>, ids: number[]): Record<number, string> {
  const out: Record<number, string> = {};
  for (const id of ids) {
    const v = store[persistedKey(id)];
    if (typeof v === 'string') out[id] = v;
  }
  return out;
}

/**
 * Add a record to the list
 */
export function addRecord(records: PersistRecord[], record: PersistRecord): PersistRecord[] {
  return [...records, record];
}

/**
 * Remove the record with this key
 */
export function removeRecord(records: PersistRecord[], key: string): PersistRecord[] {
  return records.filter((r) => r.key !== key);
}

/**
 * Change fields of the record with this key
 */
export function updateRecord(
  records: PersistRecord[],
  key: string,
  patch: Partial<Omit<PersistRecord, 'key'>>,
): PersistRecord[] {
  return records.map((r) => (r.key === key ? { ...r, ...patch } : r));
}

/** A persisted tab as it is now, with the URLs of every tab in its window */
export interface LiveMark {
  key: string;
  url: string;
  index: number;
  windowUrls: string[];
}

/**
 * Rewrite URL, index, fingerprint and last-seen time of records from the tabs now carrying them
 */
export function refreshRecords(records: PersistRecord[], live: LiveMark[], now: number): PersistRecord[] {
  const byKey = new Map(live.map((l) => [l.key, l]));
  return records.map((r) => {
    const l = byKey.get(r.key);
    return l ? { ...r, url: l.url, index: l.index, fingerprint: l.windowUrls, lastSeen: now } : r;
  });
}

/**
 * Whether now falls inside the restore period that ends at the stored deadline
 */
export function inRestorePeriod(now: number, until: unknown): boolean {
  return typeof until === 'number' && now < until;
}

/**
 * Drop records unseen for 14 days, but never while the restore period is open
 */
export function expireAfterRestore(
  records: PersistRecord[],
  now: number,
  keep: Set<string>,
  restoreUntil: unknown,
): PersistRecord[] {
  return inRestorePeriod(now, restoreUntil) ? records : expireRecords(records, now, keep);
}

/**
 * Drop records unseen for 14 days, except the kept keys
 */
export function expireRecords(records: PersistRecord[], now: number, keep: Set<string>): PersistRecord[] {
  return records.filter((r) => keep.has(r.key) || now - r.lastSeen < PERSIST_EXPIRY_MS);
}

/**
 * Whether a window's URLs overlap the record's fingerprint enough to be the same window
 */
function sameWindow(fingerprint: string[], windowUrls: string[]): boolean {
  const { jaccard, shared } = scoreUrlSets(fingerprint, windowUrls);
  const distinct = scoreUrlSets(fingerprint, fingerprint).shared;
  return jaccard >= URL_MATCH_THRESHOLD && shared >= Math.min(URL_MATCH_MIN_SHARED, distinct);
}

/**
 * Match each record to the open tab with its URL, in a window that looks like the old one, nearest its old index, never claiming a tab twice
 */
export function rematch(
  records: PersistRecord[],
  tabs: CandidateTab[],
): { record: PersistRecord; tabId: number }[] {
  const claimed = new Set<number>();
  const out: { record: PersistRecord; tabId: number }[] = [];
  for (const record of records) {
    let best: CandidateTab | undefined;
    for (const t of tabs) {
      if (t.url !== record.url || claimed.has(t.id)) continue;
      if (!sameWindow(record.fingerprint, t.windowUrls)) continue;
      if (!best || Math.abs(t.index - record.index) < Math.abs(best.index - record.index)) best = t;
    }
    if (!best) continue;
    claimed.add(best.id);
    out.push({ record, tabId: best.id });
  }
  return out;
}
