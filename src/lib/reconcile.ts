import { bestUrlMatch } from './match';

export type WindowInfo = { id: number; urls: string[] };

/** A project reduced to the identity + URL set the reconciler needs. */
export type ProjectRef = { id: string; urls: string[] };

/**
 * Decide which unbound windows should auto-bind to a project. Pure: callers
 * supply the current windows (with their live tab URLs), the projects (each
 * with its latest-snapshot URLs), and the live binding state; this returns the
 * binds to apply.
 *
 * A window qualifies for a project only on strong tab-URL overlap with the
 * project's latest snapshot (see `bestUrlMatch` in `match.ts`), so we never
 * silently mis-bind a window to the wrong project. A project already bound to a
 * live window is skipped (first-wins), and within a single pass no project is
 * assigned to two windows.
 */
export function planReconcile(
  windows: WindowInfo[],
  projects: ProjectRef[],
  boundWindowIds: ReadonlySet<number>,
  boundProjectIds: ReadonlySet<string>,
): { windowId: number; projectId: string }[] {
  const result: { windowId: number; projectId: string }[] = [];
  const taken = new Set(boundProjectIds);
  for (const win of windows) {
    if (boundWindowIds.has(win.id)) continue;
    const candidates = projects.filter((p) => !taken.has(p.id));
    const match = bestUrlMatch(win.urls, candidates);
    if (!match) continue;
    result.push({ windowId: win.id, projectId: match.match.id });
    taken.add(match.match.id);
  }
  return result;
}
