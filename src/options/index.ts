import type {
  ExportAllResponse,
  GetSettingsResponse,
  ImportAllRequest,
  ImportAllResponse,
  ListProjectsResponse,
  RestoreSnapshotResponse,
  SetSettingsResponse,
} from '../lib/messages';
import type { Project, Snapshot } from '../lib/types';
import type { SettingsState } from '../lib/settings';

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
    else (node as unknown as Record<string, unknown>)[k] = v;
  }
  for (const c of children) node.append(c);
  return node;
}

function fmtTime(t: number): string {
  if (!t) return '—';
  return new Date(t).toLocaleString();
}

function newestSnapshotOf(p: Project): Snapshot | null {
  const auto = (['hour', 'day', 'week', 'month'] as const)
    .map((k) => p.autoSlots[k])
    .filter((s): s is Snapshot => s !== null);
  const all = [...auto, ...p.named];
  if (all.length === 0) return null;
  return all.reduce((a, b) => (a.takenAt > b.takenAt ? a : b));
}

function formatSize(snap: Snapshot): string {
  const tabs = tabCountOf(snap);
  const groups = snap.groups.length;
  return `${tabs} ${tabs === 1 ? 'tab' : 'tabs'} · ${groups} ${groups === 1 ? 'group' : 'groups'}`;
}

function autoCount(p: Project): number {
  return (['hour', 'day', 'week', 'month'] as const).filter((k) => p.autoSlots[k]).length;
}

const list = () => document.getElementById('list')!;

async function render(banner?: string): Promise<void> {
  const r = await send<ListProjectsResponse>({ type: 'listProjects' });
  list().replaceChildren();

  if (banner) {
    const b = el('div', { class: 'banner' }, [banner]);
    list().append(b);
  }

  if (!r.ok || r.projects.length === 0) {
    const empty = el('div', { class: 'empty' });
    empty.append(el('h2', {}, ['No projects yet']));
    empty.append(
      el('p', {}, ['Open a project window in Chrome and use the Tabtastic! popup to save it.']),
    );
    list().append(empty);
    return;
  }

  const table = el('table');
  const thead = el('thead');
  const headRow = el('tr');
  for (const h of ['Name', 'Auto', 'Named', 'Last save', '']) {
    headRow.append(el('th', {}, [h]));
  }
  thead.append(headRow);
  table.append(thead);

  const tbody = el('tbody');
  for (const p of r.projects) {
    const tr = el('tr');
    tr.dataset.id = p.id;
    const nameTd = el('td');
    const nameSpan = el('span', { class: 'project-name' }, [p.name]);
    nameTd.append(nameSpan);
    tr.append(nameTd);
    tr.append(el('td', {}, [`${autoCount(p)}/4`]));
    tr.append(el('td', {}, [String(p.named.length)]));

    // T29 — Last save cell shows timestamp + size of the latest snapshot.
    const newest = newestSnapshotOf(p);
    const lastCell = el('td');
    if (newest) {
      lastCell.append(
        el('div', {}, [fmtTime(newest.takenAt)]),
        el('div', { class: 'last-size' }, [formatSize(newest)]),
      );
    } else {
      lastCell.textContent = '—';
    }
    tr.append(lastCell);

    const actions = el('td', { class: 'actions' });
    const restoreBtn = el('button', { class: 'disclosure' }, ['Snapshots ▸']);
    restoreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleRestorePanel(tr, p, restoreBtn);
    });
    const renameBtn = el('button', {}, ['Rename']);
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      beginRename(tr, p);
    });
    const deleteBtn = el('button', { class: 'danger' }, ['Delete']);
    deleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      beginDelete(tr, p);
    });
    actions.append(restoreBtn, renameBtn, deleteBtn);
    tr.append(actions);

    // T30 — whole-row click toggles the snapshots panel (less alarming than
    // a "Restore" action button). Buttons + inputs handle their own events
    // via stopPropagation; everything else falls through to row toggle.
    tr.classList.add('clickable-row');
    tr.addEventListener('click', (e) => {
      const target = e.target as Element | null;
      if (target?.closest('button, input, a')) return;
      toggleRestorePanel(tr, p, restoreBtn);
    });

    tbody.append(tr);
  }
  table.append(tbody);
  list().append(table);
}

function beginRename(tr: HTMLTableRowElement, p: Project): void {
  const nameTd = tr.cells[0]!;
  const input = el('input', { type: 'text', value: p.name }) as HTMLInputElement;
  nameTd.replaceChildren(input);
  input.focus();
  input.select();
  const finish = async (commit: boolean): Promise<void> => {
    if (commit && input.value.trim() && input.value !== p.name) {
      await send({ type: 'renameProject', projectId: p.id, name: input.value.trim() });
    }
    render();
  };
  input.addEventListener('blur', () => void finish(true));
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void finish(true);
    if (e.key === 'Escape') void finish(false);
  });
}

// T24 — expandable restore picker per project row. Shows every snapshot
// (named first, then auto slots) with an Open button per entry.
function toggleRestorePanel(
  tr: HTMLTableRowElement,
  p: Project,
  btn: HTMLButtonElement,
): void {
  const next = tr.nextElementSibling as HTMLTableRowElement | null;
  if (next?.classList.contains('restore-panel')) {
    next.remove();
    btn.textContent = 'Snapshots ▸';
    tr.classList.remove('row-expanded');
    return;
  }
  btn.textContent = 'Snapshots ▾';
  tr.classList.add('row-expanded');
  const panelRow = document.createElement('tr');
  panelRow.className = 'restore-panel';
  const cell = document.createElement('td');
  cell.colSpan = tr.cells.length;
  panelRow.append(cell);

  const inner = el('div', { class: 'restore-panel-inner' });

  const named = p.named;
  const autoEntries = (['hour', 'day', 'week', 'month'] as const)
    .map((slot) => ({ slot, snap: p.autoSlots[slot] }))
    .filter((s): s is { slot: 'hour' | 'day' | 'week' | 'month'; snap: Snapshot } => !!s.snap);

  if (named.length === 0 && autoEntries.length === 0) {
    inner.append(el('div', { class: 'restore-empty' }, ['No snapshots yet for this project.']));
  } else {
    if (named.length > 0) {
      inner.append(el('div', { class: 'restore-heading' }, ['Named snapshots']));
      for (const s of named) {
        inner.append(makeSnapshotEntry(p.id, s, s.label ?? '(unnamed)', fmtTime(s.takenAt)));
      }
    }
    if (autoEntries.length > 0) {
      inner.append(el('div', { class: 'restore-heading' }, ['Auto-saves']));
      for (const { slot, snap } of autoEntries) {
        const slotLabel = slot.charAt(0).toUpperCase() + slot.slice(1);
        inner.append(makeSnapshotEntry(p.id, snap, slotLabel, fmtTime(snap.takenAt)));
      }
    }
  }

  cell.append(inner);
  tr.after(panelRow);
}

function tabCountOf(snap: Snapshot): number {
  return snap.groups.reduce((n, g) => n + g.tabs.length, 0) + snap.ungroupedTabs.length;
}

function makeSnapshotEntry(
  projectId: string,
  snap: Snapshot,
  label: string,
  taken: string,
): HTMLDivElement {
  const row = el('div', { class: 'restore-entry' });
  row.append(el('span', { class: 'restore-entry-label' }, [label]));

  const tabs = tabCountOf(snap);
  const groups = snap.groups.length;
  const counts = el('span', { class: 'restore-entry-counts' });
  counts.append(
    el('span', { class: 'restore-count-num' }, [String(tabs)]),
    el('span', { class: 'restore-count-unit' }, [tabs === 1 ? 'tab' : 'tabs']),
    el('span', { class: 'restore-count-sep' }, ['·']),
    el('span', { class: 'restore-count-num' }, [String(groups)]),
    el('span', { class: 'restore-count-unit' }, [groups === 1 ? 'group' : 'groups']),
  );
  row.append(counts);

  row.append(el('span', { class: 'restore-entry-time' }, [taken]));
  const open = el('button', {}, ['Open in new window']);
  open.addEventListener('click', async () => {
    open.disabled = true;
    open.textContent = 'Opening…';
    const r = await send<RestoreSnapshotResponse>({
      type: 'restoreSnapshot',
      projectId,
      snapshotId: snap.id,
    });
    open.disabled = false;
    if (r.ok) {
      open.textContent = 'Opened ✓';
      if (r.failures.length > 0) {
        row.append(
          el('div', { class: 'restore-entry-failures' }, [
            `${r.failures.length} tab${r.failures.length === 1 ? '' : 's'} could not be restored.`,
          ]),
        );
      }
    } else {
      open.textContent = 'Open in new window';
      row.append(el('div', { class: 'restore-entry-failures' }, [`Error: ${r.error}`]));
    }
  });
  row.append(open);
  return row;
}

function beginDelete(tr: HTMLTableRowElement, p: Project): void {
  // Inline confirmation row.
  const actionsCell = tr.cells[tr.cells.length - 1]!;
  actionsCell.replaceChildren();
  const confirm = el('button', { class: 'danger' }, ['Confirm delete']);
  const cancel = el('button', {}, ['Cancel']);
  actionsCell.append(confirm, cancel);
  confirm.addEventListener('click', async () => {
    await send({ type: 'deleteProject', projectId: p.id });
    render();
  });
  cancel.addEventListener('click', () => render());
}

async function exportAll(): Promise<void> {
  const r = await send<ExportAllResponse>({ type: 'exportAll' });
  const blob = new Blob([JSON.stringify(r.data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tabtastic-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

async function importFile(file: File): Promise<void> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    render('Import failed: file is not valid JSON.');
    return;
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { version?: number }).version !== 1
  ) {
    render('Import failed: expected a Tabtastic! v1 export file.');
    return;
  }

  const dialog = document.getElementById('strategy-dialog') as HTMLDialogElement;
  dialog.showModal();
  dialog.addEventListener(
    'close',
    async () => {
      if (dialog.returnValue !== 'ok') return;
      const strategy = (
        dialog.querySelector('input[name="strategy"]:checked') as HTMLInputElement
      ).value as ImportAllRequest['strategy'];
      const r = await send<ImportAllResponse>({
        type: 'importAll',
        data: parsed as ImportAllRequest['data'],
        strategy,
      });
      if (r.ok) {
        render(
          `Import complete: ${r.imported} imported, ${r.skipped} skipped, ${r.renamed} renamed.`,
        );
      } else {
        render(`Import failed: ${r.error}`);
      }
    },
    { once: true },
  );
}

document.getElementById('export')!.addEventListener('click', () => void exportAll());
document.getElementById('importBtn')!.addEventListener('click', () => {
  (document.getElementById('importFile') as HTMLInputElement).click();
});
document.getElementById('importFile')!.addEventListener('change', (e) => {
  const file = (e.target as HTMLInputElement).files?.[0];
  if (file) void importFile(file);
});

void render();

// Settings toggle — load current value then persist changes.
const autoIdentifyCheckbox = document.getElementById('autoIdentify')! as HTMLInputElement;

/**
 * Look up an element by id with its expected type
 */
function byId<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}
const sleepOn = byId<HTMLInputElement>('staleSleepEnabled');
const sleepDays = byId<HTMLInputElement>('staleSleepDays');
const listOn = byId<HTMLInputElement>('staleListEnabled');
const listDays = byId<HTMLInputElement>('staleListDays');
const staleHint = byId<HTMLElement>('staleHint');
const closeOn = byId<HTMLInputElement>('staleCloseEnabled');
const closeDays = byId<HTMLInputElement>('staleCloseDays');
const scope = byId<HTMLSelectElement>('staleScope');
const staleError = byId<HTMLElement>('staleError');
const dupRadios = document.querySelectorAll<HTMLInputElement>('input[name="duplicateMode"]');

send<GetSettingsResponse>({ type: 'getSettings' }).then((r) => {
  const s = r.settings;
  autoIdentifyCheckbox.checked = s.autoIdentify;
  sleepOn.checked = s.staleSleepEnabled;
  sleepDays.value = String(s.staleSleepDays);
  listOn.checked = s.staleListEnabled;
  listDays.value = String(s.staleListDays);
  closeOn.checked = s.staleCloseEnabled;
  closeDays.value = String(s.staleCloseDays);
  scope.value = s.staleScope;
  updateHint();
  dupRadios.forEach((radio) => (radio.checked = radio.value === s.duplicateMode));
});

/**
 * Read a day count from an input, or null when it is not a whole number of at least 1
 */
function dayCount(input: HTMLInputElement): number | null {
  const n = Number(input.value);
  return input.value !== '' && Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * Show the hint when auto-close would close tabs before the list threshold is reached
 */
function updateHint(): void {
  const list = dayCount(listDays);
  const close = dayCount(closeDays);
  staleHint.hidden = !(closeOn.checked && list !== null && close !== null && close <= list);
}

/**
 * Save the tidying settings, leaving out any day count that is invalid
 */
function saveTidying(): void {
  const sleep = dayCount(sleepDays);
  const close = dayCount(closeDays);
  const list = dayCount(listDays);
  let error = '';
  if (sleepOn.checked && sleep === null) error = 'Sleep needs a whole number of days, 1 or more.';
  else if (listOn.checked && list === null) error = 'Listing needs a whole number of days, 1 or more.';
  else if (closeOn.checked && close === null) error = 'Close needs a whole number of days, 1 or more.';
  else if (sleepOn.checked && closeOn.checked && close !== null && sleep !== null && close <= sleep) {
    error = `Close needs to come after sleep: more than ${sleep} days.`;
  }
  updateHint();
  staleError.textContent = error;
  staleError.hidden = !error;
  closeDays.setAttribute('aria-invalid', String(Boolean(error)));
  const patch: Partial<SettingsState> = {
    staleScope: scope.value === 'all' ? 'all' : 'projects',
  };
  if (!error) {
    patch.staleSleepEnabled = sleepOn.checked;
    patch.staleListEnabled = listOn.checked;
    patch.staleCloseEnabled = closeOn.checked;
    if (list !== null) patch.staleListDays = list;
    if (sleep !== null) patch.staleSleepDays = sleep;
    if (close !== null) patch.staleCloseDays = close;
  }
  void send<SetSettingsResponse>({ type: 'setSettings', patch });
}

for (const input of [sleepOn, listOn, closeOn, scope]) input.addEventListener('change', saveTidying);
for (const input of [sleepDays, listDays, closeDays]) input.addEventListener('change', saveTidying);
dupRadios.forEach((radio) =>
  radio.addEventListener('change', () => {
    void send<SetSettingsResponse>({
      type: 'setSettings',
      patch: { duplicateMode: radio.value === 'sweep' ? 'sweep' : 'tidy' },
    });
  }),
);

autoIdentifyCheckbox.addEventListener('change', () => {
  void send<SetSettingsResponse>({
    type: 'setSettings',
    patch: { autoIdentify: autoIdentifyCheckbox.checked },
  });
});
