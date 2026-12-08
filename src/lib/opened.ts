export const OPENED_QUIET_KEY = 'openedQuietUntil';
export const OPENED_QUIET_MS = 30_000;

/**
 * The session-storage key holding when a tab was opened
 */
export function openedKey(tabId: number): string {
  return `opened:${tabId}`;
}

/**
 * Pick the opened times for the given tab ids out of a session-storage read
 */
export function openedFrom(store: Record<string, unknown>, ids: number[]): Record<number, number> {
  const out: Record<number, number> = {};
  for (const id of ids) {
    const v = store[openedKey(id)];
    if (typeof v === 'number') out[id] = v;
  }
  return out;
}

/**
 * The session-storage key marking a tab about to be reopened by Undo at this url
 */
export function pendingKey(url: string): string {
  return `openedPending:${url}`;
}

export type OpenedDecision = { write?: number; quietUntil?: number };

/**
 * Decide what to store for a newly created tab: a carried time, now, or the start of a quiet window
 */
export function decideOpened(
  now: number,
  quietUntil: unknown,
  existing: unknown,
  pending: unknown,
): OpenedDecision {
  if (typeof pending === 'number') {
    return pending >= 0 && typeof existing !== 'number' ? { write: pending } : {};
  }
  if (typeof existing === 'number') return {};
  if (typeof quietUntil !== 'number') return { quietUntil: now + OPENED_QUIET_MS };
  if (now < quietUntil) return {};
  return { write: now };
}
