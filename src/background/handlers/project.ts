import { autoSave, bindings, ensureHydrated, storage } from '../runtime';
import { updateIconsForWindow } from '../icon-state';
import { reconcileBindings } from '../reconcile';
import { bestUrlMatch } from '../../lib/match';
import { latestSnapshotUrls } from '../../lib/snapshot';
import { windowTabUrls } from '../window-urls';
import type {
  DeleteProjectRequest,
  FindProjectByNameRequest,
  GetCurrentRequest,
  ListProjectsRequest,
  RebindWindowRequest,
  RenameProjectRequest,
  SaveAsProjectRequest,
  SuggestRebindRequest,
} from '../../lib/messages';

type Req =
  | GetCurrentRequest
  | SaveAsProjectRequest
  | RebindWindowRequest
  | ListProjectsRequest
  | RenameProjectRequest
  | DeleteProjectRequest
  | FindProjectByNameRequest
  | SuggestRebindRequest;

chrome.runtime.onMessage.addListener((msg: Req, _sender, sendResponse) => {
  if (
    msg?.type !== 'getCurrent' &&
    msg?.type !== 'saveAsProject' &&
    msg?.type !== 'rebindWindow' &&
    msg?.type !== 'listProjects' &&
    msg?.type !== 'renameProject' &&
    msg?.type !== 'deleteProject' &&
    msg?.type !== 'findProjectByName' &&
    msg?.type !== 'suggestRebind'
  ) {
    return undefined;
  }
  (async () => {
    await ensureHydrated();
    try {
      if (msg.type === 'getCurrent') {
        // Auto-bind any named-but-unbound windows before reporting state, so the
        // popup reflects the link without the user touching the dropdown.
        await reconcileBindings();
        // populate: true so `tabs` is hydrated — windowTitle is informational
        // and comes from the active tab's title.
        const win = await chrome.windows.getLastFocused({ populate: true });
        const wid = win.id;
        const projectId = wid !== undefined ? bindings.projectIdFor(wid) : undefined;
        const project = projectId ? await storage.getProject(projectId) : undefined;
        sendResponse({
          ok: true,
          windowId: wid,
          windowTitle: win.tabs?.find((t) => t.active)?.title ?? '',
          projectId,
          project,
        });
      } else if (msg.type === 'saveAsProject') {
        // Rebind path is handled separately via rebindWindow.
        const id = crypto.randomUUID();
        const project = {
          id,
          name: msg.name,
          createdAt: Date.now(),
          autoSlots: { hour: null, day: null, week: null, month: null },
          named: [],
        };
        await storage.upsertProject(project);
        await bindings.bind(msg.windowId, id);
        await autoSave.tick(msg.windowId, id);
        void updateIconsForWindow(msg.windowId);
        sendResponse({ ok: true, projectId: id });
      } else if (msg.type === 'rebindWindow') {
        const project = await storage.getProject(msg.projectId);
        if (!project) {
          sendResponse({ ok: false, error: 'project not found' });
          return;
        }
        // Drop any existing binding of this project, then bind the window.
        await bindings.unbindProject(msg.projectId);
        await bindings.bind(msg.windowId, msg.projectId);
        await autoSave.tick(msg.windowId, msg.projectId);
        void updateIconsForWindow(msg.windowId);
        sendResponse({ ok: true });
      } else if (msg.type === 'listProjects') {
        const projects = await storage.listProjects();
        sendResponse({ ok: true, projects });
      } else if (msg.type === 'renameProject') {
        const p = await storage.getProject(msg.projectId);
        if (!p) {
          sendResponse({ ok: false, error: 'project not found' });
          return;
        }
        p.name = msg.name;
        await storage.upsertProject(p);
        sendResponse({ ok: true });
      } else if (msg.type === 'deleteProject') {
        const wid = bindings.windowIdFor(msg.projectId);
        await storage.deleteProject(msg.projectId);
        await bindings.unbindProject(msg.projectId);
        if (wid !== undefined) void updateIconsForWindow(wid);
        sendResponse({ ok: true });
      } else if (msg.type === 'findProjectByName') {
        const all = await storage.listProjects();
        const project = all.find((p) => p.name === msg.name) ?? null;
        sendResponse({ ok: true, project });
      } else if (msg.type === 'suggestRebind') {
        const win = await chrome.windows.get(msg.windowId, { populate: true });
        const windowUrls = windowTabUrls(win);
        const all = await storage.listProjects();
        // Skip projects already bound to a live window — first-wins binding
        // semantics mean re-binding them would no-op anyway. Carry each
        // candidate's latest-snapshot URLs (for matching) and the Project
        // itself (to return in the suggestion).
        const candidates = all
          .filter((p) => bindings.windowIdFor(p.id) === undefined)
          .map((p) => ({ id: p.id, urls: latestSnapshotUrls(p), project: p }));
        const m = bestUrlMatch(windowUrls, candidates);
        sendResponse({
          ok: true,
          suggestion: m ? { project: m.match.project, reason: 'url-match' } : null,
        });
      }
    } catch (e) {
      sendResponse({ ok: false, error: (e as Error).message });
    }
  })();
  return true; // async response
});
