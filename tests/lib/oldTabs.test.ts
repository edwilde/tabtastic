import { describe, it, expect } from 'vitest';
import {
  agoLabel,
  dayLabel,
  daysAgo,
  dropPersist,
  hintLabel,
  hostOf,
  isPersistEntry,
  persistHint,
  popBatch,
  pushBatch,
  pushPersist,
  remapClosed,
  removeBatch,
  restoreBatch,
  takeBatch,
  removeTab,
  spanLabel,
} from '../../src/lib/oldTabs';
import type { ReopenTab } from '../../src/lib/messages';
import type { UndoEntry } from '../../src/lib/oldTabs';

const DAY = 86_400_000;
const NOW = new Date(2026, 11, 8, 12).getTime();
const tab = (n: number): ReopenTab => ({ url: `https://e.test/${n}`, index: n });

describe('dayLabel', () => {
  /**
   * Check a date this year has no year
   */
  it('formats day and month', () => {
    expect(dayLabel(new Date(2026, 10, 4, 9).getTime(), NOW)).toBe('4 Nov');
  });

  /**
   * Check a date from another year carries the year
   */
  it('adds the year when it differs', () => {
    expect(dayLabel(new Date(2025, 10, 4, 9).getTime(), NOW)).toBe('4 Nov 2025');
  });
});

describe('daysAgo', () => {
  /**
   * Check partial days round to the nearest whole day
   */
  it('rounds to whole days', () => {
    expect(daysAgo(NOW - 34 * DAY - 3 * 3_600_000, NOW)).toBe(34);
    expect(daysAgo(NOW - 34 * DAY - 15 * 3_600_000, NOW)).toBe(35);
  });

  /**
   * Check a future timestamp is clamped to zero
   */
  it('never goes negative', () => {
    expect(daysAgo(NOW + DAY, NOW)).toBe(0);
  });
});

describe('spanLabel and agoLabel', () => {
  /**
   * Check zero, one and many days read naturally
   */
  it('words the day counts', () => {
    expect(spanLabel(0)).toBe('today');
    expect(spanLabel(1)).toBe('1 day');
    expect(spanLabel(34)).toBe('34 days');
    expect(agoLabel(0)).toBe('today');
    expect(agoLabel(1)).toBe('1 day ago');
    expect(agoLabel(34)).toBe('34 days ago');
  });
});

describe('hostOf', () => {
  /**
   * Check www. is dropped and other subdomains are kept
   */
  it('strips a leading www.', () => {
    expect(hostOf('https://www.example.com/a?b=1')).toBe('example.com');
    expect(hostOf('https://docs.example.com/')).toBe('docs.example.com');
  });

  /**
   * Check an unparseable URL gives an empty string
   */
  it('returns an empty string for a bad URL', () => {
    expect(hostOf('not a url')).toBe('');
    expect(hostOf('')).toBe('');
  });
});

describe('hintLabel', () => {
  /**
   * Check macOS gets the command key and everything else Ctrl
   */
  it('picks the label by platform', () => {
    expect(hintLabel('MacIntel')).toBe('⌘Z');
    expect(hintLabel('macOS')).toBe('⌘Z');
    expect(hintLabel('Win32')).toBe('Ctrl+Z');
    expect(hintLabel('')).toBe('Ctrl+Z');
  });
});

describe('undo stack', () => {
  /**
   * Check batches pop newest first and an empty batch is not stored
   */
  it('pops the latest batch and ignores empty ones', () => {
    const stack: ReopenTab[][] = [];
    pushBatch(stack, [tab(1)]);
    pushBatch(stack, []);
    pushBatch(stack, [tab(2), tab(3)]);
    expect(stack).toHaveLength(2);
    expect(popBatch(stack)).toEqual([tab(2), tab(3)]);
    expect(popBatch(stack)).toEqual([tab(1)]);
    expect(popBatch(stack)).toBeUndefined();
  });

  /**
   * Check removing a tab leaves the rest of its batch and drops an emptied batch
   */
  it('removes one tab from whichever batch holds it', () => {
    const a = tab(1);
    const b = tab(2);
    const c = tab(3);
    const stack: ReopenTab[][] = [[a], [b, c]];
    removeTab(stack, c);
    expect(stack).toEqual([[a], [b]]);
    removeTab(stack, a);
    expect(stack).toEqual([[b]]);
  });

  /**
   * Check a tab not on the stack changes nothing
   */
  it('ignores a tab it does not hold', () => {
    const stack: ReopenTab[][] = [[tab(1)]];
    removeTab(stack, tab(1));
    expect(stack).toHaveLength(1);
  });
});

describe('remapClosed', () => {
  /**
   * Check reopened tabs pair old ids with new ones by input order and leave the map
   */
  it('pairs each closed tab with its new id', () => {
    const a = tab(1);
    const b = tab(2);
    const c = tab(3);
    const closed = new Map([[10, a], [20, b], [30, c]]);
    const pairs = remapClosed(closed, [b, a], [201, 101]);
    expect(pairs).toEqual([{ from: 10, to: 101 }, { from: 20, to: 201 }]);
    expect([...closed.keys()]).toEqual([30]);
  });

  /**
   * Check a tab that could not be reopened stays recorded
   */
  it('keeps a tab whose reopen failed', () => {
    const a = tab(1);
    const closed = new Map([[10, a]]);
    expect(remapClosed(closed, [a], [null])).toEqual([]);
    expect(closed.size).toBe(1);
  });
});

describe('removeBatch', () => {
  /**
   * Check the named batch goes even when a newer batch was pushed after it
   */
  it('removes the given batch, not the top one', () => {
    const first = [tab(1)];
    const newer = [tab(2)];
    const stack: ReopenTab[][] = [first];
    stack.push(newer);
    removeBatch(stack, first);
    expect(stack).toEqual([newer]);
    expect(stack[0]).toBe(newer);
  });

  /**
   * Check a batch that is not on the stack changes nothing
   */
  it('ignores a batch it does not hold', () => {
    const stack: ReopenTab[][] = [[tab(1)]];
    removeBatch(stack, [tab(1)]);
    expect(stack).toHaveLength(1);
  });
});

describe('takeBatch and restoreBatch', () => {
  /**
   * Check a taken batch reports its index and leaves the stack
   */
  it('takes a batch and reports where it was', () => {
    const a = [tab(1)];
    const b = [tab(2)];
    const stack: ReopenTab[][] = [a, b];
    expect(takeBatch(stack, a)).toBe(0);
    expect(stack).toEqual([b]);
    expect(takeBatch(stack, a)).toBe(-1);
    expect(stack).toHaveLength(1);
  });

  /**
   * Check a restored batch returns to its old position, clamped to the stack length
   */
  it('restores a batch to its old position', () => {
    const a = [tab(1)];
    const b = [tab(2)];
    const stack: ReopenTab[][] = [a, b];
    const at = takeBatch(stack, a);
    restoreBatch(stack, a, at);
    expect(stack[0]).toBe(a);
    restoreBatch(stack, [tab(9)], 7);
    expect(stack).toHaveLength(3);
    expect(stack[2]![0]!.index).toBe(9);
  });
});

describe('persistHint', () => {
  /**
   * Check macOS names the Option key and other platforms name Alt
   */
  it('names the modifier for the platform', () => {
    expect(persistHint('MacIntel')).toBe('Hold Option to persist');
    expect(persistHint('Win32')).toBe('Hold Alt to persist');
  });
});

describe('persist entries on the undo stack', () => {
  /**
   * Check a persist entry is told apart from a closed batch
   */
  it('recognises persist entries', () => {
    const stack: UndoEntry[] = [[tab(1)]];
    const entry = pushPersist(stack, 7, true);
    expect(entry).toEqual({ kind: 'persist', tabId: 7, on: true });
    expect(isPersistEntry(stack[0]!)).toBe(false);
    expect(isPersistEntry(stack[1]!)).toBe(true);
  });

  /**
   * Check popping returns whichever entry is newest, persist or close
   */
  it('pops the newest entry whatever its kind', () => {
    const stack: UndoEntry[] = [];
    pushBatch(stack, [tab(1)]);
    const entry = pushPersist(stack, 7, false);
    expect(popBatch(stack)).toBe(entry);
    expect(popBatch(stack)).toEqual([tab(1)]);
  });

  /**
   * Check dropping removes only the newest matching persist entry
   */
  it('drops the newest entry for that tab and state', () => {
    const stack: UndoEntry[] = [];
    pushPersist(stack, 7, true);
    const newest = pushPersist(stack, 7, true);
    pushPersist(stack, 7, false);
    const other = pushPersist(stack, 8, true);
    dropPersist(stack, 7, true);
    expect(stack).toHaveLength(3);
    expect(stack).not.toContain(newest);
    expect(stack).toContain(other);
    expect(stack.filter((e) => isPersistEntry(e) && e.tabId === 7 && e.on)).toHaveLength(1);
  });

  /**
   * Check removing a closed tab leaves persist entries alone
   */
  it('keeps persist entries when removing a closed tab', () => {
    const t = tab(1);
    const stack: UndoEntry[] = [];
    pushBatch(stack, [t]);
    pushPersist(stack, 7, true);
    removeTab(stack, t);
    expect(stack).toEqual([{ kind: 'persist', tabId: 7, on: true }]);
    const again: UndoEntry[] = [];
    pushBatch(again, [t]);
    pushPersist(again, 7, true);
    removeTab(again, tab(99));
    expect(again).toHaveLength(2);
  });
});
