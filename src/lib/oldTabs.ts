// Pure helpers for the "due to close" popover and list: date wording, host
// names, the platform undo hint, and the popup-wide stack of closed batches.

import type { ReopenTab } from './messages';

const DAY_MS = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * A short calendar date such as "4 Nov", with the year when it is not this year
 */
export function dayLabel(ts: number, now: number): string {
  const d = new Date(ts);
  const base = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === new Date(now).getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

/**
 * Whole days between a timestamp and now, never negative
 */
export function daysAgo(ts: number, now: number): number {
  return Math.max(0, Math.round((now - ts) / DAY_MS));
}

/**
 * A day count in words: "today", "1 day" or "34 days"
 */
export function spanLabel(days: number): string {
  if (days === 0) return 'today';
  return `${days} day${days === 1 ? '' : 's'}`;
}

/**
 * A day count as an age: "today", "1 day ago" or "34 days ago"
 */
export function agoLabel(days: number): string {
  return days === 0 ? 'today' : `${spanLabel(days)} ago`;
}

/**
 * The host of a URL without a leading www., or an empty string when it is not a URL
 */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * The undo shortcut to show for a platform string
 */
export function hintLabel(platform: string): string {
  return /mac/i.test(platform) ? '⌘Z' : 'Ctrl+Z';
}

/**
 * Add a batch of closed tabs to the stack, ignoring an empty batch
 */
export function pushBatch(stack: ReopenTab[][], batch: ReopenTab[]): void {
  if (batch.length) stack.push(batch);
}

/**
 * Take the most recently closed batch off the stack
 */
export function popBatch(stack: ReopenTab[][]): ReopenTab[] | undefined {
  return stack.pop();
}

/**
 * Remove one tab from whichever batch holds it, dropping a batch left empty
 */
export function removeTab(stack: ReopenTab[][], tab: ReopenTab): void {
  for (let i = stack.length - 1; i >= 0; i--) {
    const batch = stack[i]!;
    const at = batch.indexOf(tab);
    if (at === -1) continue;
    batch.splice(at, 1);
    if (!batch.length) stack.splice(i, 1);
    return;
  }
}

/**
 * Re-key the closed-tab records of reopened tabs to their new ids, returning each old and new id pair
 */
export function remapClosed(
  closed: Map<number, ReopenTab>,
  tabs: ReopenTab[],
  ids: (number | null)[],
): { from: number; to: number }[] {
  const pairs: { from: number; to: number }[] = [];
  for (const [from, tab] of [...closed]) {
    const to = ids[tabs.indexOf(tab)];
    if (to !== null && to !== undefined) {
      closed.delete(from);
      pairs.push({ from, to });
    }
  }
  return pairs;
}

/**
 * Remove a specific batch from the stack by identity, wherever it now sits
 */
export function removeBatch(stack: ReopenTab[][], batch: ReopenTab[]): void {
  const at = stack.lastIndexOf(batch);
  if (at !== -1) stack.splice(at, 1);
}

/**
 * Take a batch off the stack, returning where it sat or -1 when it was not there
 */
export function takeBatch(stack: ReopenTab[][], batch: ReopenTab[]): number {
  const at = stack.lastIndexOf(batch);
  if (at !== -1) stack.splice(at, 1);
  return at;
}

/**
 * Put a taken batch back at its old position, or at the end when the stack has shrunk
 */
export function restoreBatch(stack: ReopenTab[][], batch: ReopenTab[], at: number): void {
  stack.splice(at, 0, batch);
}
