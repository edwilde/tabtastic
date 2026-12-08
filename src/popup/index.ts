import type {
  GetCurrentResponse,
  ListProjectsResponse,
  RestoreSnapshotResponse,
  SaveAsProjectResponse,
  FindProjectByNameResponse,
  SuggestRebindResponse,
  CloseTabsResponse,
  GetTidySummaryResponse,
  GetSettingsResponse,
  PersistTabResponse,
  ReopenTab,
  ReopenTabsResponse,
  TidyWindowResponse,
} from '../lib/messages';
import type { TidyCategory } from '../lib/tidy';
import { attachDupList, attachDupPopover, detachDupPopover } from './dupPopover';
import { initOptionState } from './persist';
import { attachPersistList, persistListOpen, syncPersistRow } from './persistList';
import {
  attachOldList,
  attachOldPopover,
  detachOldPopover,
  markOldDirty,
  oldDialogOpen,
  remapOldRow,
  undoHint,
} from './oldPopover';
import { DEFAULT_SETTINGS } from '../lib/settings';
import {
  dropPersist,
  isPersistEntry,
  pushBatch,
  pushPersist,
  remapClosed,
  removeTab,
  restoreBatch,
  takeBatch,
} from '../lib/oldTabs';
import type { PersistEntry, UndoEntry } from '../lib/oldTabs';
import type { Project, Snapshot, RestoreFailure } from '../lib/types';

function send<T>(msg: unknown): Promise<T> {
  return new Promise((resolve) => chrome.runtime.sendMessage(msg, resolve as (v: T) => void));
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {},
  children: (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v as string;
    else if (k === 'dataset' && v) Object.assign(node.dataset, v);
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  for (const c of children) node.append(c);
  return node;
}

function fmtAge(t: number): string {
  const ms = Date.now() - t;
  const m = Math.round(ms / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr${h === 1 ? '' : 's'} ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

const root = () => document.getElementById('root')!;

async function render(): Promise<void> {
  const ctx = await send<GetCurrentResponse>({ type: 'getCurrent' });
  if (!ctx.ok) {
    root().textContent = 'Error loading project info.';
    return;
  }
  if (!ctx.projectId || !ctx.project) {
    renderUnboundView(ctx.windowId);
  } else {
    renderProjectView(ctx.project, ctx.windowTitle ?? '', ctx.windowId);
  }
}

async function renderUnboundView(windowId: number | undefined): Promise<void> {
  const r = root();
  r.replaceChildren();
  r.append(el('h1', {}, ['Tabtastic!']));
  r.append(el('div', { class: 'window-meta' }, ['No project bound to this window']));
  r.append(tidyBlock(windowId));

  // Fetch existing projects + a URL-based suggestion in parallel so the
  // dropdown and the auto-suggest banner can render in one pass.
  const [listResp, sugResp] = await Promise.all([
    send<ListProjectsResponse>({ type: 'listProjects' }),
    windowId !== undefined
      ? send<SuggestRebindResponse>({ type: 'suggestRebind', windowId })
      : Promise.resolve({ ok: true, suggestion: null } as SuggestRebindResponse),
  ]);
  const allProjects = listResp.ok ? listResp.projects : [];
  const suggestion = sugResp.ok ? sugResp.suggestion : null;

  // Strong suggestion banner — shown above the form for one-click rebind when
  // the window's live tabs overlap a project's latest snapshot.
  if (suggestion && windowId !== undefined) {
    const banner = el('div', { class: 'banner' });
    const lead = `Looks like project "${suggestion.project.name}" (matching tabs). Rebind this window to it?`;
    banner.append(el('div', {}, [lead]));
    const rebindBtn = el('button', { class: 'primary' }, [`Rebind to "${suggestion.project.name}"`]);
    rebindBtn.addEventListener('click', async () => {
      await send({ type: 'rebindWindow', windowId, projectId: suggestion.project.id });
      render();
    });
    banner.append(rebindBtn);
    r.append(banner);
  }

  // Combobox: free text + datalist of every existing project. Picking an
  // existing name flips the primary button to "Rebind"; a new name keeps it
  // as "Save as new project".
  const listId = 'tt-project-names';
  const input = el('input', {
    type: 'text',
    placeholder: 'Project name',
    value: '',
    // Wire the input to the datalist below.
    autocomplete: 'off',
  }) as HTMLInputElement;
  input.setAttribute('list', listId);
  r.append(input);

  const datalist = document.createElement('datalist');
  datalist.id = listId;
  for (const p of allProjects) {
    const opt = document.createElement('option');
    opt.value = p.name;
    datalist.append(opt);
  }
  r.append(datalist);

  // Hint listing existing projects when there are any but the user hasn't
  // typed — makes the dropdown affordance discoverable.
  if (allProjects.length > 0) {
    r.append(
      el('div', { class: 'window-meta hint' }, [
        `Tip: pick an existing project from the dropdown to relink this window.`,
      ]),
    );
  }

  const conflictBanner = el('div', { class: 'banner', hidden: true } as unknown as HTMLDivElement);
  r.append(conflictBanner);

  const primaryBtn = el('button', { class: 'primary' }, ['Save this window as a project']);
  r.append(primaryBtn);

  let matchedProjectId: string | null = null;

  const updateMatch = async (): Promise<void> => {
    const name = input.value.trim();
    conflictBanner.replaceChildren();
    conflictBanner.hidden = true;
    matchedProjectId = null;
    primaryBtn.textContent = 'Save this window as a project';
    if (!name) return;
    // Fast local hit first (covers the dropdown-selection path without a
    // round-trip), then a server check for canonical casing/whitespace.
    const local = allProjects.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (local) {
      matchedProjectId = local.id;
      primaryBtn.textContent = `Rebind to "${local.name}"`;
      return;
    }
    const r2 = await send<FindProjectByNameResponse>({ type: 'findProjectByName', name });
    if (r2.ok && r2.project) {
      matchedProjectId = r2.project.id;
      primaryBtn.textContent = `Rebind to "${r2.project.name}"`;
    }
  };
  input.addEventListener('input', () => void updateMatch());
  void updateMatch();

  primaryBtn.addEventListener('click', async () => {
    const name = input.value.trim();
    if (!name || windowId === undefined) return;
    if (matchedProjectId) {
      await send({ type: 'rebindWindow', windowId, projectId: matchedProjectId });
      render();
      return;
    }
    const r2 = await send<SaveAsProjectResponse>({ type: 'saveAsProject', windowId, name });
    if (r2.ok) render();
    else alertError(r2.error);
  });

  const opts = el('a', { class: 'options-link', href: '#' }, ['Manage all projects →']);
  opts.addEventListener('click', (e) => {
    e.preventDefault();
    openOptionsRobustly();
  });
  const optsRow = el('div', { class: 'notice' });
  optsRow.append(opts);
  r.append(optsRow);
}

// T25 — robustly open the options page. `chrome.runtime.openOptionsPage()`
// can no-op silently if the popup tears down mid-call. Fall back to opening
// the options HTML in a new tab.
function openOptionsRobustly(): void {
  try {
    if (typeof chrome.runtime.openOptionsPage === 'function') {
      chrome.runtime.openOptionsPage(() => {
        if (chrome.runtime.lastError) openOptionsViaTabs();
      });
      return;
    }
  } catch {
    /* fall through */
  }
  openOptionsViaTabs();
}

function openOptionsViaTabs(): void {
  const url = chrome.runtime.getURL('src/options/index.html');
  void chrome.tabs.create({ url });
}

function renderProjectView(project: Project, windowTitle: string, windowId: number | undefined): void {
  const r = root();
  r.replaceChildren();

  const heading = el('h1', {}, [project.name]);
  const gear = el(
    'button',
    {
      class: 'gear',
      type: 'button',
      title: 'Manage all projects',
      'aria-label': 'Manage all projects',
    } as Partial<HTMLButtonElement> & { class?: string; 'aria-label'?: string },
    ['⚙'],
  );
  gear.addEventListener('click', () => openOptionsRobustly());
  heading.append(gear);
  r.append(heading);
  r.append(el('div', { class: 'window-meta' }, [`Window: "${windowTitle}"`]));

  const auto = (['hour', 'day', 'week', 'month'] as const)
    .map((k) => project.autoSlots[k])
    .filter((s): s is Snapshot => s !== null);
  const lastSave = Math.max(0, ...auto.map((s) => s.takenAt), ...project.named.map((s) => s.takenAt));
  if (lastSave) {
    r.append(el('div', { class: 'window-meta' }, [`Last save: ${fmtAge(lastSave)}`]));
  }
  r.append(tidyBlock(windowId));

  const saveBtn = el('button', { class: 'primary' }, ['+ Save Named Snapshot']);
  r.append(saveBtn);

  const snapForm = el('div', { hidden: true } as unknown as HTMLDivElement);
  const labelInput = el('input', {
    type: 'text',
    placeholder: 'Snapshot name (e.g. "clean baseline")',
  }) as HTMLInputElement;
  const confirmBtn = el('button', { class: 'primary' }, ['Save']);
  const cancelBtn = el('button', {}, ['Cancel']);
  const formActions = el('div', { class: 'actions' });
  formActions.append(confirmBtn, cancelBtn);
  snapForm.append(labelInput, formActions);
  r.append(snapForm);

  saveBtn.addEventListener('click', () => {
    snapForm.hidden = false;
    saveBtn.hidden = true;
    labelInput.focus();
  });
  cancelBtn.addEventListener('click', () => {
    snapForm.hidden = true;
    saveBtn.hidden = false;
    labelInput.value = '';
  });
  confirmBtn.addEventListener('click', async () => {
    const label = labelInput.value.trim();
    if (!label) return;
    confirmBtn.classList.add('celebrate');
    await send({ type: 'saveNamedSnapshot', projectId: project.id, label });
    // Brief celebration before re-render so the user sees the affordance fire.
    await new Promise((r) => setTimeout(r, 180));
    render();
  });
  labelInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') confirmBtn.click();
    if (e.key === 'Escape') cancelBtn.click();
  });

  r.append(el('div', { class: 'section' }, ['Auto']));
  if (auto.length === 0) {
    const e = el('div', { class: 'empty first-time' });
    e.append(el('strong', {}, ['Auto-saves coming soon']));
    e.append(document.createTextNode('Make a tab change and Tabtastic! takes a snapshot in the background.'));
    r.append(e);
  }
  for (const s of auto) {
    r.append(makeSnapRow(project.id, s, fmtAge(s.takenAt), false));
  }

  r.append(el('div', { class: 'section' }, ['Named']));
  if (project.named.length === 0)
    r.append(el('div', { class: 'empty' }, ['No named snapshots']));
  for (const s of project.named) {
    r.append(makeSnapRow(project.id, s, s.label ?? '(unnamed)', true));
  }
}

function makeSnapRow(
  projectId: string,
  snap: Snapshot,
  label: string,
  deletable: boolean,
): HTMLDivElement {
  const row = el('div', { class: 'row' });
  row.append(el('span', { class: 'label' }, [label]));
  const restoreBtn = el('button', {}, ['Restore']);
  restoreBtn.addEventListener('click', async () => {
    restoreBtn.disabled = true;
    restoreBtn.textContent = 'Restoring…';
    const r = await send<RestoreSnapshotResponse>({
      type: 'restoreSnapshot',
      projectId,
      snapshotId: snap.id,
    });
    restoreBtn.disabled = false;
    restoreBtn.textContent = 'Restore';
    if (!r.ok) {
      alertError(r.error);
      return;
    }
    // T23 — show a notice nudging the user to set Chrome's "Name window" since
    // the extension API can't set it programmatically. Close on dismiss.
    renderRestoreNotice(projectId, r.failures);
  });
  row.append(restoreBtn);
  if (deletable) {
    const delBtn = el('button', { class: 'danger', title: 'Delete snapshot' }, ['×']);
    delBtn.addEventListener('click', async () => {
      const banner = el('div', { class: 'banner' }, [
        `Delete "${label}"?`,
      ]);
      const yes = el('button', { class: 'danger' }, ['Delete']);
      const no = el('button', {}, ['Cancel']);
      const acts = el('div', { class: 'actions' });
      acts.append(yes, no);
      banner.append(acts);
      row.append(banner);
      yes.addEventListener('click', async () => {
        await send({ type: 'deleteSnapshot', projectId, snapshotId: snap.id });
        render();
      });
      no.addEventListener('click', () => banner.remove());
    });
    row.append(delBtn);
  }
  return row;
}

function renderFailurePanel(failures: RestoreFailure[]): void {
  const panel = el('div', { class: 'failure-panel' });
  panel.append(el('h2', {}, ['Some tabs could not be restored']));
  const ul = el('ul');
  for (const f of failures) {
    ul.append(el('li', {}, [`${f.url} — ${f.reason}`]));
  }
  panel.append(ul);
  root().append(panel);
}

// T23 — window-name restoration notice. After a restore, the new window is
// already bound to the project (so the popup will show the right name when
// reopened), but Chrome's MV3 extension API can't set the OS-level window
// name programmatically. Best we can do is tell the user how to re-apply it.
async function renderRestoreNotice(
  projectId: string,
  failures: RestoreFailure[],
): Promise<void> {
  const list = await send<{ ok: true; projects: { id: string; name: string }[] }>({
    type: 'listProjects',
  });
  const proj = list.projects.find((p) => p.id === projectId);
  const name = proj?.name ?? 'Project';

  const banner = el('div', { class: 'banner restore-notice' });
  banner.append(el('div', {}, [`Restored as "${name}".`]));
  banner.append(
    el('div', { class: 'subtle' }, [
      'Right-click a tab in the new window → Name window → ',
      el('strong', {}, [name]),
      ' so Chrome shows the project name in the OS title bar.',
    ]),
  );
  const close = el('button', {}, ['OK']);
  close.addEventListener('click', () => window.close());
  banner.append(close);
  root().append(banner);

  if (failures.length > 0) renderFailurePanel(failures);
}

function alertError(msg: string): void {
  const banner = el('div', { class: 'banner' }, [`Error: ${msg}`]);
  root().append(banner);
}

void render();

// T4: window gauge. One tick per tab (proportional blocks for big windows),
// a legend, and a Tidy link that closes duplicates and due-to-close tabs.
const GAUGE_TICK_LIMIT = 60;
const LEGEND: [TidyCategory, string][] = [
  ['active', 'active'],
  ['asleep', 'asleep'],
  ['close', 'old'],
  ['duplicate', 'duplicate'],
];

// Closed batches and persists made from this popup, newest last; Cmd/Ctrl+Z reverses the top one.
const undoStack: UndoEntry[] = [];
// The reopen record of each due tab closed one at a time, so Undo can find its batch.
const closedById = new Map<number, ReopenTab>();
let tidyCtx: { block: HTMLElement; windowId: number } | null = null;

/**
 * Whether the event target is somewhere the user types text
 */
function isTextTarget(t: EventTarget | null): boolean {
  const n = t as HTMLElement | null;
  return !!n && (n.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName));
}

let undoing = false;
let fillGen = 0;
let staleDays: number | undefined;

/**
 * Reopen the most recently closed batch; an open due-tab dialog is updated in place, otherwise the gauge refreshes
 */
async function undoLast(): Promise<void> {
  const ctx = tidyCtx;
  const batch = undoStack[undoStack.length - 1];
  if (!ctx || !batch || undoing) return;
  if (isPersistEntry(batch)) {
    await undoPersist(ctx, batch);
    return;
  }
  undoing = true;
  const at = takeBatch(undoStack, batch);
  const held = new Map([...closedById].filter(([, t]) => batch.includes(t)));
  for (const id of held.keys()) closedById.delete(id);
  /**
   * Put the claimed entries back after a failed reopen
   */
  const giveBack = (): void => {
    restoreBatch(undoStack, batch, at);
    for (const [id, t] of held) closedById.set(id, t);
  };
  try {
    let r: ReopenTabsResponse;
    try {
      r = await send<ReopenTabsResponse>({ type: 'reopenTabs', windowId: ctx.windowId, tabs: batch });
    } catch (e) {
      giveBack();
      alertError((e as Error).message);
      return;
    }
    if (!r?.ok) {
      giveBack();
      alertError(r?.error ?? 'Could not reopen tabs');
      return;
    }
    const pairs = remapClosed(held, batch, r.ids);
    if (oldDialogOpen(ctx.block)) {
      markOldDirty(ctx.block);
      ctx.block.querySelector('.tidy-status')?.remove();
      for (const { from, to } of pairs) remapOldRow(ctx.block, from, to);
    } else {
      const active = document.activeElement;
      const refocus = !active || active === document.body || ctx.block.contains(active);
      await fillTidy(ctx.block, ctx.windowId);
      if (refocus) focusGauge(ctx.block);
    }
  } finally {
    undoing = false;
  }
}

/**
 * Persist or release a tab, recording it for Undo; `undo` reverses an earlier one instead. Resolves true on success
 */
async function setPersisted(tabId: number, on: boolean, undo: boolean): Promise<boolean> {
  const r = await send<PersistTabResponse>({ type: 'persistTab', tabId, on });
  if (!r?.ok) {
    if (!/No tab with id/.test(r?.error ?? '')) alertError(r?.error ?? 'Could not update the tab');
    return false;
  }
  if (undo) dropPersist(undoStack, tabId, !on);
  else pushPersist(undoStack, tabId, on);
  return true;
}

/**
 * Reverse a persist or release; an open dialog row is updated in place, otherwise the gauge refreshes
 */
async function undoPersist(ctx: { block: HTMLElement; windowId: number }, entry: PersistEntry): Promise<void> {
  undoing = true;
  const at = takeBatch(undoStack, entry);
  try {
    const r = await send<PersistTabResponse>({ type: 'persistTab', tabId: entry.tabId, on: !entry.on });
    if (!r?.ok) {
      restoreBatch(undoStack, entry, at);
      alertError(r?.error ?? 'Could not update the tab');
      return;
    }
    if (persistListOpen(ctx.block) && syncPersistRow(ctx.block, entry.tabId, !entry.on)) return;
    if (oldDialogOpen(ctx.block) && entry.on) {
      markOldDirty(ctx.block);
      ctx.block.querySelector('.tidy-status')?.remove();
      if (remapOldRow(ctx.block, entry.tabId, entry.tabId)) return;
    }
    const active = document.activeElement;
    const refocus = !active || active === document.body || ctx.block.contains(active);
    await fillTidy(ctx.block, ctx.windowId);
    if (refocus) focusGauge(ctx.block);
  } finally {
    undoing = false;
  }
}

/**
 * Focus the legend entry, else a gauge tick, else the gauge itself
 */
function focusGauge(block: HTMLElement): void {
  const target = block.querySelector<HTMLElement>('.legend button, .gauge button');
  if (target) {
    target.focus({ preventScroll: true });
    return;
  }
  const gauge = block.querySelector<HTMLElement>('.gauge');
  gauge?.setAttribute('tabindex', '-1');
  gauge?.focus({ preventScroll: true });
}

initOptionState();

document.addEventListener('keydown', (e) => {
  const mod = undoHint() === '⌘Z' ? e.metaKey : e.ctrlKey;
  if (!mod || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'z' || isTextTarget(e.target)) return;
  if (!undoStack.length) return;
  e.preventDefault();
  void undoLast();
});

/**
 * Create the gauge container and fill it once the window summary arrives
 */
function tidyBlock(windowId: number | undefined): HTMLElement {
  const block = el('div', { class: 'tidy', hidden: true } as unknown as HTMLDivElement);
  if (windowId !== undefined) void fillTidy(block, windowId);
  return block;
}

/**
 * Render the gauge, legend and Tidy action for a window into the block
 */
async function fillTidy(
  block: HTMLElement,
  windowId: number,
  closed: ReopenTab[] = [],
  focus = false,
  persisted: PersistEntry | null = null,
): Promise<void> {
  const gen = ++fillGen;
  const resp = await send<GetTidySummaryResponse>({ type: 'getTidySummary', windowId });
  if (gen !== fillGen) return;
  if (!resp?.ok || resp.summary.categories.length === 0) {
    block.hidden = true;
    return;
  }
  const { categories, counts, groups } = resp.summary;
  const gauge = el('div', { class: 'gauge' });
  const ticks = categories.length <= GAUGE_TICK_LIMIT;
  const inGroup = new Set(groups.flat());
  if (counts.close && staleDays === undefined) {
    staleDays = await send<GetSettingsResponse>({ type: 'getSettings' })
      .then((r) => (r?.ok ? r.settings.staleListEnabled ? r.settings.staleListDays : r.settings.staleCloseDays : DEFAULT_SETTINGS.staleListDays))
      .catch(() => DEFAULT_SETTINGS.staleListDays);
    if (gen !== fillGen) return;
  }
  const days = staleDays ?? DEFAULT_SETTINGS.staleListDays;
  tidyCtx = { block, windowId };
  if (ticks && (groups.length || counts.close)) {
    gauge.setAttribute('role', 'group');
    gauge.setAttribute('aria-label', 'Tabs in this window');
  } else {
    gauge.setAttribute('aria-hidden', 'true');
  }
  if (ticks) {
    categories.forEach((c, i) => {
      const dup = c.category === 'duplicate' && inGroup.has(c.id);
      const due = c.category === 'close';
      const t = dup || due
        ? el('button', { type: 'button', class: `g-${c.category}` })
        : el('i', { class: `g-${c.category}` });
      t.dataset.id = String(c.id);
      if (c.persisted) t.classList.add('persisted');
      if (dup) t.setAttribute('aria-label', `Duplicate, tab ${i + 1}: ${c.title}`);
      else if (due) t.setAttribute('aria-label', `Old tab ${i + 1}: ${c.title}`);
      else t.setAttribute('aria-hidden', 'true');
      gauge.append(t);
    });
  } else {
    for (const [cat] of LEGEND) {
      if (counts[cat]) {
        const seg = el('i', { class: `g-${cat}` });
        seg.style.flexGrow = String(counts[cat]);
        gauge.append(seg);
      }
    }
  }
  const legend = el('div', { class: 'legend' });
  let dupEntry: HTMLButtonElement | undefined;
  let oldEntry: HTMLButtonElement | undefined;
  let persistEntry: HTMLButtonElement | undefined;
  for (const [cat, label] of LEGEND) {
    if (cat === 'active' || counts[cat]) {
      const word = cat === 'duplicate' && counts[cat] !== 1 ? 'duplicates' : label;
      const text = `${counts[cat]} ${word}`;
      if (cat === 'duplicate' && groups.length) {
        dupEntry = el('button', { type: 'button', class: `g-${cat}` }, [text]);
        dupEntry.setAttribute('aria-haspopup', 'dialog');
        legend.append(dupEntry);
      } else if (cat === 'close') {
        oldEntry = el('button', { type: 'button', class: `g-${cat}` }, [text]);
        oldEntry.setAttribute('aria-haspopup', 'dialog');
        legend.append(oldEntry);
      } else {
        legend.append(el('span', { class: `g-${cat}` }, [text]));
      }
    }
  }
  if (counts.persistent) {
    persistEntry = el('button', { type: 'button', class: 'g-persistent' }, [`${counts.persistent} persistent`]);
    legend.append(persistEntry);
  }
  const status = el('div', { class: 'tidy-status' });
  if (closed.length) {
    status.append(`Closed ${closed.length} tab${closed.length === 1 ? '' : 's'}. `);
    const undo = el('button', { class: 'link', type: 'button' }, ['Undo']);
    undo.addEventListener('click', async () => {
      if (undoing) return;
      if (undoStack.includes(closed)) {
        undoing = true;
        const at = takeBatch(undoStack, closed);
        try {
          const r = await send<ReopenTabsResponse>({ type: 'reopenTabs', windowId, tabs: closed });
          if (!r?.ok) {
            restoreBatch(undoStack, closed, at);
            alertError(r?.error ?? 'Could not reopen tabs');
            return;
          }
        } catch (e) {
          restoreBatch(undoStack, closed, at);
          alertError((e as Error).message);
          return;
        } finally {
          undoing = false;
        }
      }
      await fillTidy(block, windowId, [], true);
    });
    status.append(undo);
  } else if (persisted && undoStack.includes(persisted)) {
    status.append('Persisted tab. ');
    const undo = el('button', { class: 'link', type: 'button' }, ['Undo']);
    undo.addEventListener('click', () => {
      if (!undoing) void undoPersist({ block, windowId }, persisted);
    });
    status.append(undo);
  }
  /**
   * Close every tab of one category through the background, then show Undo
   */
  const tidyOnly = async (category: TidyCategory) => {
    const r = await send<TidyWindowResponse>({ type: 'tidyWindow', windowId, category });
    if (r.ok) {
      pushBatch(undoStack, r.closed);
      await fillTidy(block, windowId, r.closed, true);
    } else alertError(r.error);
  };
  if (counts.close) {
    if (status.childNodes.length) {
      const sep = el('span', { class: 'sep' }, ['|']);
      sep.setAttribute('aria-hidden', 'true');
      status.append(sep);
    }
    const go = el('button', { class: 'link', type: 'button' }, [`Close ${counts.close} old`]);
    go.addEventListener('click', () => void tidyOnly('close'));
    status.append(go);
  }
  /**
   * Refresh the gauge once a dialog closes, then restore focus
   */
  const settle = (selectors: string[]): void => {
    void fillTidy(block, windowId).then(() => {
      for (const sel of selectors) {
        const n = block.querySelector<HTMLElement>(sel);
        if (n) {
          n.focus({ preventScroll: true });
          return;
        }
      }
    });
  };
  detachDupPopover(block);
  detachOldPopover(block);
  block.replaceChildren(gauge, legend, ...(status.childNodes.length ? [status] : []));
  block.hidden = false;
  if (groups.length) {
    const dup = {
      block,
      gauge,
      groups,
      copies: new Map(categories.map((c, i) => [c.id, { ...c, pos: i + 1 }])),
      age: fmtAge,
      onClose: async (tabIds: number[]) => {
        const r = await send<CloseTabsResponse>({ type: 'closeTabs', windowId, tabIds });
        if (r.ok) {
          pushBatch(undoStack, r.closed);
          await fillTidy(block, windowId, r.closed, true);
        } else alertError(r.error);
      },
      onPersist: async (tabId: number) => {
        if (!(await setPersisted(tabId, true, false))) return;
        const top = undoStack[undoStack.length - 1];
        await fillTidy(block, windowId, [], true, top && isPersistEntry(top) ? top : null);
      },
    };
    if (ticks) attachDupPopover(dup);
    if (dupEntry) attachDupList({ ...dup, button: dupEntry, onCloseAll: () => void tidyOnly('duplicate') });
  }
  if (counts.close) {
    const rows = categories
      .map((c, i) => ({ ...c, pos: i + 1 }))
      .filter((c) => c.category === 'close');
    const old = {
      block,
      gauge,
      rows,
      now: Date.now(),
      days,
      /**
       * Close one due tab and remember how to put it back
       */
      onClose: async (tabId: number): Promise<ReopenTab[]> => {
        const r = await send<CloseTabsResponse>({ type: 'closeTabs', windowId, tabIds: [tabId] });
        if (!r.ok) {
          alertError(r.error);
          throw new Error(r.error);
        }
        if (r.closed[0]) {
          closedById.set(tabId, r.closed[0]);
          pushBatch(undoStack, r.closed);
        }
        return r.closed;
      },
      /**
       * Reopen one due tab and take it off the undo stack
       */
      onUndo: async (tabId: number): Promise<number | null> => {
        const t = closedById.get(tabId);
        if (!t) return null;
        if (undoing) throw new Error('An undo is already running');
        undoing = true;
        closedById.delete(tabId);
        removeTab(undoStack, t);
        /**
         * Put the claimed entry back after a failed reopen
         */
        const giveBack = (): void => {
          closedById.set(tabId, t);
          pushBatch(undoStack, [t]);
        };
        try {
          const r = await send<ReopenTabsResponse>({ type: 'reopenTabs', windowId, tabs: [t] });
          if (!r?.ok) {
            giveBack();
            alertError(r?.error ?? 'Could not reopen tabs');
            throw new Error(r?.error ?? 'Could not reopen tabs');
          }
          return r.ids[0] ?? null;
        } catch (e) {
          if (closedById.get(tabId) !== t) giveBack();
          throw e;
        } finally {
          undoing = false;
        }
      },
      onPersist: setPersisted,
      onSettle: settle,
    };
    if (ticks) attachOldPopover(old);
    if (oldEntry) attachOldList({ ...old, button: oldEntry, onCloseAll: () => void tidyOnly('close') });
  }
  if (persistEntry) {
    const rows = categories
      .map((c, i) => ({ ...c, pos: i + 1 }))
      .filter((c) => c.persisted);
    attachPersistList({
      block,
      gauge,
      button: persistEntry,
      rows,
      now: Date.now(),
      onPersist: setPersisted,
      onSettle: settle,
    });
  }
  if (focus) block.querySelector<HTMLButtonElement>('.tidy-status button')?.focus({ preventScroll: true });
}
