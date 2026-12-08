import { describe, it, expect } from 'vitest';
import { persistedFrom, persistedKey, rematch } from '../../src/lib/persist';

const rec = (url: string, index: number) => ({ url, index, persistedAt: 1 });

describe('persistedFrom', () => {
  /**
   * Check only numeric marks for the requested ids are returned
   */
  it('reads numeric marks for the given ids', () => {
    const store = { [persistedKey(1)]: 5, [persistedKey(2)]: 'x', [persistedKey(3)]: 9 };
    expect(persistedFrom(store, [1, 2])).toEqual({ 1: 5 });
  });
});

describe('rematch', () => {
  /**
   * Check the copy nearest the old index is chosen when a URL is open twice
   */
  it('picks the nearest index for the same URL', () => {
    const tabs = [{ id: 10, url: 'a', index: 0 }, { id: 11, url: 'a', index: 5 }];
    expect(rematch([rec('a', 4)], tabs).map((m) => m.tabId)).toEqual([11]);
  });

  /**
   * Check a record with no open tab at its URL is dropped
   */
  it('drops a record with no matching tab', () => {
    expect(rematch([rec('gone', 0)], [{ id: 1, url: 'a', index: 0 }])).toEqual([]);
  });

  /**
   * Check one tab is never claimed by two records
   */
  it('never claims a tab twice', () => {
    const got = rematch([rec('a', 0), rec('a', 0)], [{ id: 1, url: 'a', index: 0 }]);
    expect(got.map((m) => m.tabId)).toEqual([1]);
  });

  /**
   * Check a second record takes the other copy once the first is claimed
   */
  it('gives each record its own copy', () => {
    const tabs = [{ id: 1, url: 'a', index: 0 }, { id: 2, url: 'a', index: 1 }];
    expect(rematch([rec('a', 0), rec('a', 0)], tabs).map((m) => m.tabId)).toEqual([1, 2]);
  });
});
