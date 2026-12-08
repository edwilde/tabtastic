// Safety snapshots taken before the sweep closes many tabs at once.

export const SAFETY_THRESHOLD = 5;

export interface ClosePlan {
  windowId: number;
  closing: number;
}

/**
 * List the windows to snapshot first: every window losing tabs, when the sweep would close more than the threshold in total
 */
export function safetyWindows(plans: ClosePlan[], threshold = SAFETY_THRESHOLD): number[] {
  const total = plans.reduce((n, p) => n + p.closing, 0);
  if (total <= threshold) return [];
  return plans.filter((p) => p.closing > 0).map((p) => p.windowId);
}

/**
 * Label a safety snapshot with how many tabs the sweep closed from its window
 */
export function safetyLabel(closing: number): string {
  return `Before auto-close: ${closing} tab${closing === 1 ? '' : 's'}`;
}
