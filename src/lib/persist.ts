export const PERSIST_RECORDS_KEY = 'persistedTabs';

/** What is remembered of a persisted tab so it can be found again after a restart */
export interface PersistRecord {
  url: string;
  index: number;
  persistedAt: number;
}

/**
 * The session-storage key holding when a tab was persisted
 */
export function persistedKey(tabId: number): string {
  return `persisted:${tabId}`;
}

/**
 * Pick the persisted times for the given tab ids out of a session-storage read
 */
export function persistedFrom(store: Record<string, unknown>, ids: number[]): Record<number, number> {
  const out: Record<number, number> = {};
  for (const id of ids) {
    const v = store[persistedKey(id)];
    if (typeof v === 'number') out[id] = v;
  }
  return out;
}

/**
 * Match each record to the open tab with its URL nearest its old index, never claiming a tab twice and dropping records with no match
 */
export function rematch(
  records: PersistRecord[],
  tabs: { id: number; url: string; index: number }[],
): { record: PersistRecord; tabId: number }[] {
  const claimed = new Set<number>();
  const out: { record: PersistRecord; tabId: number }[] = [];
  for (const record of records) {
    let best: { id: number; index: number } | undefined;
    for (const t of tabs) {
      if (t.url !== record.url || claimed.has(t.id)) continue;
      if (!best || Math.abs(t.index - record.index) < Math.abs(best.index - record.index)) best = t;
    }
    if (!best) continue;
    claimed.add(best.id);
    out.push({ record, tabId: best.id });
  }
  return out;
}
