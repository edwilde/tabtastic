import { describe, it, expect } from 'vitest';
import { openedFrom, openedKey, decideOpened, pendingKey } from '../../src/lib/opened';

describe('openedKey', () => {
  /**
   * Check the key is the tab id behind an opened: prefix
   */
  it('prefixes the tab id', () => {
    expect(openedKey(42)).toBe('opened:42');
  });
});

describe('openedFrom', () => {
  /**
   * Check only numeric times for requested ids are returned
   */
  it('drops non-numbers, missing ids and unrequested ids', () => {
    const store = { 'opened:1': 100, 'opened:2': 'x', 'opened:4': 400, other: 5 };
    expect(openedFrom(store, [1, 2, 3])).toEqual({ 1: 100 });
  });
});

describe('pendingKey', () => {
  /**
   * Check the key is the url behind an openedPending: prefix
   */
  it('prefixes the url', () => {
    expect(pendingKey('https://a.test/')).toBe('openedPending:https://a.test/');
  });
});

describe('decideOpened', () => {
  /**
   * Check a fresh tab outside the quiet window is stamped now
   */
  it('writes now once the quiet window has passed', () => {
    expect(decideOpened(1000, 1000, undefined, undefined)).toEqual({ write: 1000 });
    expect(decideOpened(1000, 0, undefined, undefined)).toEqual({ write: 1000 });
  });

  /**
   * Check tabs created inside the quiet window are skipped
   */
  it('skips while now is before quietUntil', () => {
    expect(decideOpened(999, 1000, undefined, undefined)).toEqual({});
  });

  /**
   * Check a missing quiet key starts the window and skips
   */
  it('starts the quiet window when the key is missing', () => {
    expect(decideOpened(1000, undefined, undefined, undefined)).toEqual({ quietUntil: 31_000 });
  });

  /**
   * Check an existing time is never overwritten
   */
  it('skips when a time already exists', () => {
    expect(decideOpened(1000, 0, 5, undefined)).toEqual({});
  });

  /**
   * Check a pending carried time wins over the quiet rules
   */
  it('writes a pending time even without a quiet key', () => {
    expect(decideOpened(1000, undefined, undefined, 77)).toEqual({ write: 77 });
  });

  /**
   * Check an unknown pending time stays unknown
   */
  it('writes nothing for a pending -1', () => {
    expect(decideOpened(1000, 0, undefined, -1)).toEqual({});
  });

  /**
   * Check a pending time does not overwrite an existing one
   */
  it('keeps an existing time over a pending one', () => {
    expect(decideOpened(1000, 0, 5, 77)).toEqual({});
  });
});
