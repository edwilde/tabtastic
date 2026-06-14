import type { Project, Snapshot } from './types';

/**
 * Newest snapshot for a project by `takenAt`, across the four non-null
 * `autoSlots` plus every `named` snapshot. `null` when the project has none.
 */
export function latestSnapshot(project: Project): Snapshot | null {
  const auto = (['hour', 'day', 'week', 'month'] as const)
    .map((k) => project.autoSlots[k])
    .filter((s): s is Snapshot => s !== null);
  const all = [...auto, ...project.named];
  if (all.length === 0) return null;
  return all.reduce((a, b) => (a.takenAt > b.takenAt ? a : b));
}

/**
 * Every tab URL in a snapshot — grouped tabs first (in group order), then
 * ungrouped tabs — in order, with no de-duplication. URLs are returned raw;
 * normalisation is the scorer's job (see `scoreUrlSets` in `match.ts`).
 */
export function snapshotUrls(snapshot: Snapshot): string[] {
  const urls: string[] = [];
  for (const group of snapshot.groups) {
    for (const tab of group.tabs) urls.push(tab.url);
  }
  for (const tab of snapshot.ungroupedTabs) urls.push(tab.url);
  return urls;
}

/** Raw tab URLs of a project's latest snapshot, or `[]` when it has none. */
export function latestSnapshotUrls(project: Project): string[] {
  const snap = latestSnapshot(project);
  return snap ? snapshotUrls(snap) : [];
}
