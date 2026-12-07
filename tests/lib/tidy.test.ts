import { describe, it, expect } from 'vitest';
import {
  closeIdsOf,
  DAY_MS,
  duplicateGroups,
  duplicateIds,
  isProtected,
  staleIds,
  summarise,
  withCarriedAges,
  type TabLite,
} from '../../src/lib/tidy';

const NOW = 1_800_000_000_000;

/**
 * Build a plain, unprotected tab with overrides
 */
function tab(id: number, over: Partial<TabLite> = {}): TabLite {
  return {
    id,
    index: id,
    url: `https://example.com/page-${id}`,
    title: `Page ${id}`,
    pinned: false,
    audible: false,
    active: false,
    discarded: false,
    groupId: -1,
    lastAccessed: NOW,
    ...over,
  };
}

const ON = { staleSleepEnabled: true, staleSleepDays: 3, staleCloseEnabled: true, staleCloseDays: 14,
  staleListEnabled: false, staleListDays: 14 };

describe('isProtected', () => {
  /**
   * Check pinned, audible and active tabs are protected
   */
  it('protects pinned, audible and active tabs', () => {
    expect(isProtected(tab(1, { pinned: true }))).toBe(true);
    expect(isProtected(tab(1, { audible: true }))).toBe(true);
    expect(isProtected(tab(1, { active: true }))).toBe(true);
    expect(isProtected(tab(1))).toBe(false);
  });

  /**
   * Check non-web URLs and draft-looking pages are protected
   */
  it('protects non-http URLs and draft or edit pages', () => {
    expect(isProtected(tab(1, { url: 'chrome://settings' }))).toBe(true);
    expect(isProtected(tab(1, { title: 'Unsaved draft' }))).toBe(true);
    expect(isProtected(tab(1, { url: 'https://docs.example.com/d/abc/edit' }))).toBe(true);
    expect(isProtected(tab(1, { title: 'Editorial calendar' }))).toBe(false);
  });
});

describe('duplicateIds', () => {
  /**
   * Check the most recently used copy is kept and the others returned
   */
  it('keeps the most recently used copy', () => {
    const tabs = [
      tab(1, { url: 'https://a.test/x', lastAccessed: NOW - 5 }),
      tab(2, { url: 'https://a.test/x/', lastAccessed: NOW }),
      tab(3, { url: 'https://a.test/x', lastAccessed: NOW - 9 }),
      tab(4, { url: 'https://a.test/y' }),
    ];
    expect(duplicateIds(tabs).sort()).toEqual([1, 3]);
  });

  /**
   * Check a pinned copy beats a grouped one, and a grouped one beats a newer ungrouped one
   */
  it('prefers pinned, then grouped, over recency', () => {
    const grouped = [
      tab(1, { url: 'https://a.test/x', groupId: 7, lastAccessed: NOW - 100 }),
      tab(2, { url: 'https://a.test/x', lastAccessed: NOW }),
    ];
    expect(duplicateIds(grouped)).toEqual([2]);
    const pinned = [
      tab(1, { url: 'https://a.test/x', groupId: 7, lastAccessed: NOW }),
      tab(2, { url: 'https://a.test/x', pinned: true, lastAccessed: NOW - 100 }),
    ];
    expect(duplicateIds(pinned)).toEqual([1]);
  });

  /**
   * Check the lowest index wins when everything else ties
   */
  it('keeps the leftmost copy on a tie', () => {
    const tabs = [tab(5, { url: 'https://a.test/x', index: 2 }), tab(6, { url: 'https://a.test/x', index: 0 })];
    expect(duplicateIds(tabs)).toEqual([5]);
  });

  /**
   * Check an active or audible duplicate is never returned and the other copies still are
   */
  it('never closes an active or audible duplicate', () => {
    const tabs = [
      tab(1, { url: 'https://a.test/x', lastAccessed: NOW }),
      tab(2, { url: 'https://a.test/x', active: true, lastAccessed: NOW - 1 }),
      tab(3, { url: 'https://a.test/x', audible: true, lastAccessed: NOW - 2 }),
    ];
    expect(duplicateIds(tabs)).toEqual([1]);
  });

  /**
   * Check a newer copy of the active tab's page is still closable
   */
  it('keeps the active copy when a newer copy exists', () => {
    const tabs = [
      tab(1, { url: 'https://a.test/x', active: true, lastAccessed: NOW - 9 }),
      tab(2, { url: 'https://a.test/x', lastAccessed: NOW - 1 }),
      tab(3, { url: 'https://a.test/x', lastAccessed: NOW }),
    ];
    expect(duplicateIds(tabs).sort()).toEqual([2, 3]);
  });

  /**
   * Check draft-looking and non-web duplicates are never returned
   */
  it('never closes a draft-looking or non-web duplicate', () => {
    const draft = [
      tab(1, { url: 'https://a.test/x?compose=new', lastAccessed: NOW }),
      tab(2, { url: 'https://a.test/x?compose=new', lastAccessed: NOW - 1 }),
    ];
    expect(duplicateIds(draft)).toEqual([]);
    const internal = [
      tab(3, { url: 'chrome://settings/', lastAccessed: NOW }),
      tab(4, { url: 'chrome://settings/', lastAccessed: NOW - 1 }),
    ];
    expect(duplicateIds(internal)).toEqual([]);
  });

  /**
   * Check pages that differ only by #fragment are not duplicates, while exact copies are
   */
  it('treats different #fragments as different pages', () => {
    const tabs = [
      tab(1, { url: 'https://app.test/#/inbox' }),
      tab(2, { url: 'https://app.test/#/settings' }),
      tab(3, { url: 'https://app.test/#/inbox', index: 9 }),
    ];
    expect(duplicateIds(tabs)).toEqual([3]);
  });

  /**
   * Check new tab pages are not treated as duplicates of each other
   */
  it('ignores new tab pages', () => {
    expect(duplicateIds([tab(1, { url: 'chrome://newtab/' }), tab(2, { url: 'chrome://newtab/' })])).toEqual([]);
  });
});

describe('duplicateGroups', () => {
  /**
   * Check each group lists every copy of the page in tab order, keeper included
   */
  it('lists all copies of a duplicated page in tab order', () => {
    const tabs = [
      tab(1, { url: 'https://a.test/x', index: 4, lastAccessed: NOW }),
      tab(2, { url: 'https://a.test/y', index: 1 }),
      tab(3, { url: 'https://a.test/x', index: 0, lastAccessed: NOW - 9 }),
      tab(4, { url: 'https://a.test/x/', index: 2, lastAccessed: NOW - 5 }),
    ];
    expect(duplicateGroups(tabs)).toEqual([[3, 4, 1]]);
  });

  /**
   * Check a page whose only other copy is protected forms no group
   */
  it('skips pages with nothing Tidy could close', () => {
    const tabs = [
      tab(1, { url: 'https://a.test/x', audible: true, lastAccessed: NOW }),
      tab(2, { url: 'https://a.test/x', active: true, lastAccessed: NOW - 1 }),
      tab(3, { url: 'https://a.test/z' }),
    ];
    expect(duplicateGroups(tabs)).toEqual([]);
  });

  /**
   * Check separate duplicated pages form separate groups
   */
  it('keeps each page in its own group', () => {
    const tabs = [
      tab(1, { url: 'https://a.test/x' }),
      tab(2, { url: 'https://a.test/y' }),
      tab(3, { url: 'https://a.test/x' }),
      tab(4, { url: 'https://a.test/y' }),
    ];
    expect(duplicateGroups(tabs)).toEqual([[1, 3], [2, 4]]);
  });
});

describe('staleIds', () => {
  /**
   * Check tabs past each threshold land in sleep or close, and fresh ones in neither
   */
  it('splits tabs by days since last use', () => {
    const tabs = [
      tab(1, { lastAccessed: NOW - 2 * DAY_MS }),
      tab(2, { lastAccessed: NOW - 3 * DAY_MS }),
      tab(3, { lastAccessed: NOW - 14 * DAY_MS }),
      tab(4, { lastAccessed: undefined }),
    ];
    expect(staleIds(tabs, NOW, ON)).toEqual({ sleep: [2], close: [3] });
  });

  /**
   * Check a disabled step returns nothing for that step
   */
  it('respects each enabled flag', () => {
    const tabs = [tab(1, { lastAccessed: NOW - 20 * DAY_MS }), tab(2, { lastAccessed: NOW - 5 * DAY_MS })];
    expect(staleIds(tabs, NOW, { ...ON, staleCloseEnabled: false })).toEqual({ sleep: [1, 2], close: [] });
    expect(staleIds(tabs, NOW, { ...ON, staleSleepEnabled: false })).toEqual({ sleep: [], close: [1] });
  });

  /**
   * Check already-sleeping tabs are not slept again and protected tabs are skipped
   */
  it('skips discarded tabs for sleep and protected tabs entirely', () => {
    const tabs = [
      tab(1, { lastAccessed: NOW - 5 * DAY_MS, discarded: true }),
      tab(2, { lastAccessed: NOW - 30 * DAY_MS, pinned: true }),
      tab(3, { lastAccessed: NOW - 30 * DAY_MS, discarded: true }),
    ];
    expect(staleIds(tabs, NOW, ON)).toEqual({ sleep: [], close: [3] });
  });
});

describe('summarise', () => {
  /**
   * Check categories follow duplicate, close, asleep, active precedence and closeIds matches
   */
  it('categorises tabs and lists what Tidy closes', () => {
    const tabs = [
      tab(1, { url: 'https://a.test/x', lastAccessed: NOW }),
      tab(2, { url: 'https://a.test/x', lastAccessed: NOW - 30 * DAY_MS }),
      tab(3, { lastAccessed: NOW - 30 * DAY_MS, discarded: true }),
      tab(4, { discarded: true }),
      tab(5),
    ];
    const got = summarise(tabs, NOW, ON, true);
    expect(got.categories.map((c) => c.category)).toEqual(['active', 'duplicate', 'close', 'asleep', 'active']);
    expect(got.counts).toEqual({ active: 2, asleep: 1, close: 1, duplicate: 1, persistent: 0 });
    expect(got.closeIds).toEqual([2, 3]);
    expect(got.groups).toEqual([[1, 2]]);
  });

  /**
   * Check each tab carries the title and last-used time the popover shows
   */
  it('carries title and last use for each tab', () => {
    const got = summarise([tab(7, { title: 'Seven', lastAccessed: NOW - 5 })], NOW, ON, true);
    expect(got.categories).toEqual([
      {
        id: 7,
        category: 'active',
        title: 'Seven',
        url: 'https://example.com/page-7',
        lastAccessed: NOW - 5,
        openedAt: undefined,
      },
    ]);
  });

  /**
   * Check each tab carries its url and opened time through to the summary
   */
  it('passes openedAt and url through', () => {
    const got = summarise([tab(8, { url: 'https://example.com/x', openedAt: NOW - 9 })], NOW, ON, true);
    expect(got.categories[0]).toMatchObject({ url: 'https://example.com/x', openedAt: NOW - 9 });
  });

  /**
   * Check stale closing is not counted for a window outside the scope
   */
  it('counts no stale closes out of scope', () => {
    const tabs = [tab(1, { lastAccessed: NOW - 30 * DAY_MS })];
    const got = summarise(tabs, NOW, ON, false);
    expect(got.counts.close).toBe(0);
    expect(got.closeIds).toEqual([]);
  });
});

describe('closeIdsOf', () => {
  const tabs = [
    tab(1, { url: 'https://a.test/x' }),
    tab(2, { url: 'https://a.test/x', lastAccessed: NOW - 30 * DAY_MS }),
    tab(3, { lastAccessed: NOW - 30 * DAY_MS }),
    tab(4, { url: 'https://b.test/y' }),
    tab(5, { url: 'https://b.test/y', lastAccessed: NOW - 1 }),
  ];
  const summary = summarise(tabs, NOW, ON, true);

  /**
   * Check every closable tab is returned when no category is given
   */
  it('returns duplicates and due-to-close tabs together by default', () => {
    expect(closeIdsOf(summary)).toEqual([2, 3, 5]);
  });

  /**
   * Check only the spare copies are returned for the duplicate category
   */
  it('returns only duplicates', () => {
    expect(closeIdsOf(summary, 'duplicate')).toEqual([2, 5]);
  });

  /**
   * Check only stale tabs are returned for the close category
   */
  it('returns only due-to-close tabs', () => {
    expect(closeIdsOf(summary, 'close')).toEqual([3]);
  });

  /**
   * Check a category Tidy never closes returns nothing
   */
  it('returns nothing for active or asleep tabs', () => {
    expect(closeIdsOf(summary, 'active')).toEqual([]);
  });
});

describe('withCarriedAges', () => {
  /**
   * Check a reopened tab unused since its reopening takes its old last-used time
   */
  it('restores the last use of an untouched reopened tab', () => {
    const got = withCarriedAges([tab(1, { lastAccessed: NOW }), tab(2, { lastAccessed: NOW })], {
      1: { was: NOW - 20 * DAY_MS, at: NOW },
    });
    expect(got.map((t) => t.lastAccessed)).toEqual([NOW - 20 * DAY_MS, NOW]);
  });

  /**
   * Check a reopened tab used since its reopening keeps its live last-used time
   */
  it('drops the carried age once the tab is used again', () => {
    const got = withCarriedAges([tab(1, { lastAccessed: NOW + 5 })], { 1: { was: NOW - 20 * DAY_MS, at: NOW } });
    expect(got[0]?.lastAccessed).toBe(NOW + 5);
  });
});

const LIST_ONLY = { ...ON, staleCloseEnabled: false, staleListEnabled: true, staleListDays: 7 };

describe('old tabs listed by the list threshold', () => {
  /**
   * Check a tab past the list threshold is old with auto-close off
   */
  it('marks a tab old by the list threshold with auto-close off', () => {
    const got = summarise([tab(1, { lastAccessed: NOW - 8 * DAY_MS }), tab(2, { lastAccessed: NOW - 6 * DAY_MS })], NOW, LIST_ONLY, true);
    expect(got.categories.map((c) => c.category)).toEqual(['close', 'active']);
    expect(got.closeIds).toEqual([1]);
  });

  /**
   * Check the sweep closes nothing when only listing is on
   */
  it('staleIds closes nothing when only listing is on', () => {
    const tabs = [tab(1, { lastAccessed: NOW - 30 * DAY_MS })];
    expect(staleIds(tabs, NOW, LIST_ONLY).close).toEqual([]);
  });

  /**
   * Check protected tabs are never listed as old
   */
  it('does not list protected tabs', () => {
    const old = NOW - 30 * DAY_MS;
    const got = summarise([tab(1, { lastAccessed: old, pinned: true }), tab(2, { lastAccessed: old, title: 'Draft notes' })], NOW, LIST_ONLY, true);
    expect(got.counts.close).toBe(0);
  });

  /**
   * Check tabs in an out-of-scope window are never listed as old
   */
  it('does not list tabs out of scope', () => {
    const got = summarise([tab(1, { lastAccessed: NOW - 30 * DAY_MS })], NOW, LIST_ONLY, false);
    expect(got.counts.close).toBe(0);
  });

  /**
   * Check listing off leaves a tab idle past the list days as active
   */
  it('does not list when listing is off', () => {
    const got = summarise([tab(1, { lastAccessed: NOW - 30 * DAY_MS })], NOW, { ...LIST_ONLY, staleListEnabled: false }, true);
    expect(got.counts.close).toBe(0);
  });

  /**
   * Check a tab past the auto-close threshold is old even when below the list threshold
   */
  it('lists a tab past the auto-close threshold when listing is off', () => {
    const got = summarise([tab(1, { lastAccessed: NOW - 20 * DAY_MS })], NOW, { ...ON, staleListEnabled: false }, true);
    expect(got.counts.close).toBe(1);
  });

  /**
   * Check a duplicate stays a duplicate rather than old
   */
  it('duplicates win over old', () => {
    const old = NOW - 30 * DAY_MS;
    const got = summarise([tab(1, { url: 'https://example.com/x', lastAccessed: old }), tab(2, { url: 'https://example.com/x', lastAccessed: old })], NOW, LIST_ONLY, true);
    expect(got.counts.duplicate).toBe(1);
    expect(got.counts.close).toBe(1);
  });
});

describe('persisted tabs', () => {
  const old = NOW - 30 * DAY_MS;

  /**
   * Check a persisted tab is never listed to close at the list or auto-close thresholds
   */
  it('is never close in the summary', () => {
    const got = summarise([tab(1, { lastAccessed: old, persisted: true, persistedAt: 5 })], NOW, { ...ON, staleListEnabled: true, staleListDays: 7 }, true);
    expect(got.categories[0]?.category).toBe('active');
    expect(got.counts.close).toBe(0);
    expect(got.closeIds).toEqual([]);
  });

  /**
   * Check the summary counts persisted tabs and carries the persisted time
   */
  it('counts persisted tabs and keeps asleep category', () => {
    const got = summarise([tab(1, { discarded: true, persisted: true, persistedAt: 5 }), tab(2)], NOW, ON, true);
    expect(got.counts.persistent).toBe(1);
    expect(got.counts.asleep).toBe(1);
    expect(got.categories[0]).toMatchObject({ persisted: true, persistedAt: 5 });
  });

  /**
   * Check staleIds never closes a persisted tab but may still sleep it
   */
  it('is slept but not closed by staleIds', () => {
    const closeOld = tab(1, { lastAccessed: old, persisted: true });
    const sleepOld = tab(2, { lastAccessed: NOW - 5 * DAY_MS, persisted: true });
    const got = staleIds([closeOld, sleepOld], NOW, ON);
    expect(got.close).toEqual([]);
    expect(got.sleep).toEqual([1, 2]);
  });

  /**
   * Check a persisted tab and an ordinary copy are not a duplicate
   */
  it('does not duplicate against an ordinary copy', () => {
    const tabs = [tab(1, { url: 'https://example.com/x', persisted: true }), tab(2, { url: 'https://example.com/x' })];
    expect(duplicateIds(tabs)).toEqual([]);
    expect(duplicateGroups(tabs)).toEqual([]);
  });

  /**
   * Check three copies with one persisted still group the other two
   */
  it('leaves the other copies as a group', () => {
    const url = 'https://example.com/x';
    const tabs = [tab(1, { url, persisted: true }), tab(2, { url }), tab(3, { url })];
    expect(duplicateIds(tabs)).toHaveLength(1);
    expect(duplicateGroups(tabs)).toEqual([[2, 3]]);
  });
});
