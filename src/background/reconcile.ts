// T28 — auto-bind windows to their project by URL overlap with the latest
// snapshot. Bindings live in chrome.storage.session and are wiped on browser
// restart, so after a restart every window starts unbound. This pass re-links
// any unbound window whose live tab URLs strongly overlap a project's latest
// snapshot URLs, with no popup interaction — covering the common "restart
// unlinked everything" case.
// T3 — the pass is skipped when the auto-identify setting is off (autoIdentify:false),
// costing only one chrome.storage.local read instead of a full getAll + scoring pass.

import { autoSave, bindings, ensureHydrated, settings, storage } from './runtime';
import { updateIconsForWindow } from './icon-state';
import { planReconcile, type ProjectRef, type WindowInfo } from '../lib/reconcile';
import { latestSnapshotUrls } from '../lib/snapshot';
import { windowTabUrls } from './window-urls';

export async function reconcileBindings(): Promise<void> {
  if (!(await settings.read()).autoIdentify) return;

  await ensureHydrated();

  let wins: chrome.windows.Window[];
  try {
    // populate: true hydrates `tabs`, whose URLs we match against snapshots.
    wins = await chrome.windows.getAll({ populate: true });
  } catch {
    return; // no windows / API unavailable — nothing to reconcile
  }

  const windows: WindowInfo[] = wins
    .filter((w): w is chrome.windows.Window & { id: number } => w.id !== undefined)
    .map((w) => ({ id: w.id, urls: windowTabUrls(w) }));

  const allProjects = await storage.listProjects();
  const projects: ProjectRef[] = allProjects.map((p) => ({
    id: p.id,
    urls: latestSnapshotUrls(p),
  }));
  const boundWindowIds = new Set(bindings.allBoundWindows());
  const boundProjectIds = new Set(
    [...boundWindowIds]
      .map((wid) => bindings.projectIdFor(wid))
      .filter((pid): pid is string => pid !== undefined),
  );

  const plan = planReconcile(windows, projects, boundWindowIds, boundProjectIds);
  for (const { windowId, projectId } of plan) {
    await bindings.bind(windowId, projectId);
    await autoSave.tick(windowId, projectId);
    void updateIconsForWindow(windowId);
  }
}
