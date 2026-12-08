import { describe, it, expect } from 'vitest';
import {
  PERSIST_EXPIRY_MS,
  addRecord,
  expireAfterRestore,
  expireRecords,
  inRestorePeriod,
  refreshRecords,
  persistedKey,
  persistedKeysFrom,
  rematch,
  removeRecord,
  updateRecord,
  type CandidateTab,
  type PersistRecord,
} from '../../src/lib/persist';

const WIN = ['https://a.test/1', 'https://a.test/2', 'https://a.test/3'];

/**
 * Build a record with overrides
 */
function rec(key: string, url: string, index: number, over: Partial<PersistRecord> = {}): PersistRecord {
  return { key, url, index, persistedAt: 1, fingerprint: WIN, lastSeen: 1000, ...over };
}

/**
 * Build a candidate tab with overrides
 */
function cand(id: number, url: string, index: number, windowUrls: string[] = WIN): CandidateTab {
  return { id, url, index, windowUrls };
}

describe('persistedKeysFrom', () => {
  /**
   * Check only string keys for the requested ids are returned
   */
  it('reads string keys for the given ids', () => {
    const store = { [persistedKey(1)]: 'k1', [persistedKey(2)]: 5, [persistedKey(3)]: 'k3' };
    expect(persistedKeysFrom(store, [1, 2])).toEqual({ 1: 'k1' });
  });
});

describe('record mutations', () => {
  /**
   * Check add appends and remove deletes by key
   */
  it('adds and removes by key', () => {
    const added = addRecord([rec('a', 'u', 0)], rec('b', 'u', 1));
    expect(added.map((r) => r.key)).toEqual(['a', 'b']);
    expect(removeRecord(added, 'a').map((r) => r.key)).toEqual(['b']);
  });

  /**
   * Check update changes only the record with that key
   */
  it('updates only the matching record', () => {
    const got = updateRecord([rec('a', 'u', 0), rec('b', 'u', 0)], 'b', { index: 9 });
    expect(got.map((r) => r.index)).toEqual([0, 9]);
  });

  /**
   * Check records unseen for 14 days expire unless kept
   */
  it('expires at 14 days unless kept', () => {
    const now = 1000 + PERSIST_EXPIRY_MS;
    const list = [rec('old', 'u', 0), rec('kept', 'u', 0), rec('fresh', 'u', 0, { lastSeen: now - 1 })];
    expect(expireRecords(list, now, new Set(['kept'])).map((r) => r.key)).toEqual(['kept', 'fresh']);
    expect(expireRecords(list, now - 1, new Set()).map((r) => r.key)).toEqual(['old', 'kept', 'fresh']);
  });
});

describe('rematch', () => {
  /**
   * Check the copy nearest the old index is chosen when a URL is open twice
   */
  it('picks the nearest index for the same URL', () => {
    const tabs = [cand(10, WIN[0]!, 0), cand(11, WIN[0]!, 5)];
    expect(rematch([rec('a', WIN[0]!, 4)], tabs).map((m) => m.tabId)).toEqual([11]);
  });

  /**
   * Check a record with no open tab at its URL is not matched
   */
  it('skips a record with no matching tab', () => {
    expect(rematch([rec('a', 'https://gone.test/', 0)], [cand(1, WIN[0]!, 0)])).toEqual([]);
  });

  /**
   * Check one tab is never claimed by two records
   */
  it('never claims a tab twice', () => {
    const got = rematch([rec('a', WIN[0]!, 0), rec('b', WIN[0]!, 0)], [cand(1, WIN[0]!, 0)]);
    expect(got.map((m) => m.tabId)).toEqual([1]);
  });

  /**
   * Check a tab in an unrelated window is not matched even with the same URL
   */
  it('requires the window to look like the old one', () => {
    const other = ['https://z.test/1', 'https://z.test/2', WIN[0]!];
    expect(rematch([rec('a', WIN[0]!, 0)], [cand(1, WIN[0]!, 0, other)])).toEqual([]);
  });

  /**
   * Check a one-tab window can still match its own single-URL fingerprint
   */
  it('matches a single-tab fingerprint', () => {
    const one = [WIN[0]!];
    expect(rematch([rec('a', WIN[0]!, 0, { fingerprint: one })], [cand(1, WIN[0]!, 0, one)])).toHaveLength(1);
  });
});

describe('refreshRecords', () => {
  /**
   * Check a record is rewritten from its live tab and others are untouched
   */
  it('rewrites only records that have a live tab', () => {
    const live = [{ key: 'a', url: 'https://n.test/', index: 7, windowUrls: ['x', 'y'] }];
    const got = refreshRecords([rec('a', 'u', 0), rec('b', 'u', 0)], live, 5000);
    expect(got[0]).toMatchObject({ url: 'https://n.test/', index: 7, fingerprint: ['x', 'y'], lastSeen: 5000 });
    expect(got[1]).toEqual(rec('b', 'u', 0));
  });
});

describe('inRestorePeriod', () => {
  /**
   * Check the period is open only before its stored deadline
   */
  it('is open before the deadline only', () => {
    expect(inRestorePeriod(10, 11)).toBe(true);
    expect(inRestorePeriod(11, 11)).toBe(false);
    expect(inRestorePeriod(10, undefined)).toBe(false);
    expect(inRestorePeriod(10, '99')).toBe(false);
  });
});

describe('expireAfterRestore', () => {
  /**
   * Check nothing expires while the restore period is open, and old records do once it ends
   */
  it('keeps old records during the restore period only', () => {
    const now = 1000 + PERSIST_EXPIRY_MS;
    const list = [rec('old', 'u', 0)];
    expect(expireAfterRestore(list, now, new Set(), now + 1)).toHaveLength(1);
    expect(expireAfterRestore(list, now, new Set(), now)).toHaveLength(0);
  });
});
