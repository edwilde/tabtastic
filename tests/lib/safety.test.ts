import { describe, it, expect } from 'vitest';
import { safetyLabel, safetyWindows } from '../../src/lib/safety';

describe('safetyWindows', () => {
  /**
   * Check nothing is snapshotted when the sweep closes exactly the threshold in total
   */
  it('takes no snapshot at five tabs in total', () => {
    expect(safetyWindows([{ windowId: 1, closing: 3 }, { windowId: 2, closing: 2 }])).toEqual([]);
  });

  /**
   * Check every window losing tabs is snapshotted once the total passes the threshold
   */
  it('snapshots each affected window above five in total', () => {
    expect(
      safetyWindows([
        { windowId: 1, closing: 4 },
        { windowId: 2, closing: 0 },
        { windowId: 3, closing: 2 },
      ]),
    ).toEqual([1, 3]);
  });
});

describe('safetyLabel', () => {
  /**
   * Check the label names the count with the right plural
   */
  it('names the tab count', () => {
    expect(safetyLabel(1)).toBe('Before auto-close: 1 tab');
    expect(safetyLabel(7)).toBe('Before auto-close: 7 tabs');
  });
});
