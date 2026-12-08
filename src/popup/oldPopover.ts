// Old tabs for the window gauge. Hovering or clicking an old tick opens
// a single-tab popover; the "N old" legend entry opens a list of every
// old tab. Each Close turns into Undo in place.

import type { ReopenTab } from '../lib/messages';
import { agoLabel, dayLabel, daysAgo, hintLabel, hostOf, spanLabel } from '../lib/oldTabs';
import { SHUT, engaged, fitBody, make, shutOthers, withIcon } from './dupPopover';
import { labelPair, persistTitle } from './persist';

export interface OldTab {
  id: number;
  /** 1-based position of the tab in its window */
  pos: number;
  title: string;
  url: string;
  lastAccessed?: number;
  openedAt?: number;
}

interface OldShared {
  block: HTMLElement;
  gauge: HTMLElement;
  rows: OldTab[];
  now: number;
  /** The unused-days threshold shown in the list header */
  days: number;
  /** Close one tab; resolves to what was closed, empty when the tab is already gone */
  onClose: (id: number) => Promise<ReopenTab[]>;
  /** Put one closed tab back; resolves to its new tab id, or null when it could not be made */
  onUndo: (id: number) => Promise<number | null>;
  /** Persist or release one tab; `undo` marks reversing an earlier persist or release. Resolves true when it took effect */
  onPersist: (id: number, on: boolean, undo: boolean) => Promise<boolean>;
  /** Re-sync the summary after changes; selectors are tried in order to find what to focus afterwards */
  onSettle?: (focusSelectors: string[]) => void;
}

export type OldPopoverOptions = OldShared;

export interface OldListOptions extends OldShared {
  /** The legend entry that opens the list */
  button: HTMLButtonElement;
  /** Close every remaining due tab in one batch */
  onCloseAll: () => void;
}

type RowState = 'open' | 'closed' | 'gone' | 'persisted';

const NS = 'http://www.w3.org/2000/svg';
const states = new WeakMap<HTMLElement, Map<number, RowState>>();
const remaps = new WeakMap<HTMLElement, Map<number, (to: number) => HTMLButtonElement>>();
const owned = new WeakMap<HTMLElement, AbortController>();
const dirtyBlocks = new WeakSet<HTMLElement>();

/**
 * The abort signal for the listeners this module wires to a block
 */
function ownSignal(block: HTMLElement): AbortSignal {
  let ctl = owned.get(block);
  if (!ctl) {
    ctl = new AbortController();
    owned.set(block, ctl);
  }
  return ctl.signal;
}

/**
 * Whether the due-tab popover or list is open on the block
 */
export function oldDialogOpen(block: HTMLElement): boolean {
  return block.classList.contains('old-open') || block.classList.contains('old-list-open');
}

/**
 * Note that a due tab changed state, so closing the dialog re-syncs the summary
 */
export function markOldDirty(block: HTMLElement): void {
  dirtyBlocks.add(block);
}

/**
 * Return a reopened tab's row to open under its new id and focus its button; false when no row is showing
 */
export function remapOldRow(block: HTMLElement, from: number, to: number): boolean {
  const btn = remaps.get(block)?.get(from)?.(to);
  btn?.focus({ preventScroll: true });
  return !!btn;
}

/**
 * The undo shortcut for this platform
 */
export function undoHint(): string {
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return hintLabel(nav.userAgentData?.platform ?? nav.platform ?? '');
}

/**
 * Remove open state and remembered row states from the block
 */
export function detachOldPopover(block: HTMLElement): void {
  owned.get(block)?.abort();
  owned.delete(block);
  dirtyBlocks.delete(block);
  remaps.delete(block);
  states.delete(block);
  block.classList.remove('old-open', 'old-list-open');
}

/**
 * The remembered state of each due tab for this block
 */
function stateMap(block: HTMLElement): Map<number, RowState> {
  let m = states.get(block);
  if (!m) {
    m = new Map();
    states.set(block, m);
  }
  return m;
}

/**
 * The "Tab N · host" line for a due tab
 */
function subLine(r: OldTab): string {
  const host = hostOf(r.url);
  return host ? `Tab ${r.pos} · ${host}` : `Tab ${r.pos}`;
}

/**
 * The "Opened" date, or "not known" when the tab's open time was never recorded
 */
function openedText(r: OldTab, now: number): string {
  return r.openedAt === undefined ? 'not known' : dayLabel(r.openedAt, now);
}

/**
 * The "Last used" date with its age, or "not known"
 */
function usedText(r: OldTab, now: number): string {
  if (r.lastAccessed === undefined) return 'not known';
  return `${dayLabel(r.lastAccessed, now)}, ${agoLabel(daysAgo(r.lastAccessed, now))}`;
}

/**
 * The one-line "Used 4 Nov (34 days) · opened 2 Nov" summary for the list
 */
function usedLine(r: OldTab, now: number): string {
  const used =
    r.lastAccessed === undefined
      ? 'Used: not known'
      : `Used ${dayLabel(r.lastAccessed, now)} (${spanLabel(daysAgo(r.lastAccessed, now))})`;
  return `${used} · opened ${openedText(r, now)}`;
}

interface ActionView {
  /** The title element to strike through once closed */
  title: HTMLElement;
  /** The line that explains the closed state */
  note: HTMLElement;
  /** The text the note shows while the tab is still open */
  idle: string;
  /** Called after a state change the user made */
  changed: () => void;
  /** Called when the row is renumbered to a reopened tab's id */
  remapped?: (to: number) => void;
}

/**
 * Build the Close button for a due tab; it becomes Undo in place once the tab closes or is persisted
 */
function makeAction(o: OldShared, r: OldTab, view: ActionView): HTMLButtonElement {
  const map = stateMap(o.block);
  const b = make('button', 'dup-close old-act g-close');
  b.type = 'button';
  /**
   * The gauge tick for this due tab
   */
  const tick = () => o.gauge.querySelector<HTMLElement>(`[data-id="${r.id}"]`);

  /**
   * Draw the button, title and note for the current state
   */
  const paint = (): void => {
    const st = map.get(r.id) ?? 'open';
    b.disabled = false;
    b.removeAttribute('aria-label');
    b.removeAttribute('aria-keyshortcuts');
    b.removeAttribute('title');
    b.removeAttribute('aria-description');
    b.className = 'dup-close old-act g-close';
    view.title.classList.toggle('old-struck', st === 'closed' || st === 'gone');
    view.note.textContent = view.idle;
    const t = tick();
    t?.classList.toggle('old-gone', st !== 'open');
    if (t instanceof HTMLButtonElement) {
      t.disabled = st !== 'open';
      const lead = st === 'open' ? 'Old tab' : st === 'persisted' ? 'Persisted, tab' : 'Closed, tab';
      t.setAttribute('aria-label', `${lead} ${r.pos}: ${r.title}`);
    }
    if (st === 'open') {
      b.className = 'dup-close old-act g-close opt-swap';
      b.title = persistTitle();
      b.setAttribute('aria-description', persistTitle());
      b.replaceChildren(make('span', 'dup-sw'), labelPair(`Close tab ${r.pos}`, `Persist tab ${r.pos}`));
    } else if (st === 'persisted') {
      b.className = 'dup-close old-act old-undo';
      b.setAttribute('aria-label', `Undo persist of tab ${r.pos}`);
      b.setAttribute('aria-keyshortcuts', undoHint() === '⌘Z' ? 'Meta+Z' : 'Control+Z');
      b.replaceChildren('Undo', make('kbd', 'old-kbd', undoHint()));
      view.note.textContent = "Persisted. It won't be listed again";
    } else if (st === 'closed') {
      b.className = 'dup-close old-act old-undo';
      b.setAttribute('aria-label', `Undo close of tab ${r.pos}`);
      b.setAttribute('aria-keyshortcuts', undoHint() === '⌘Z' ? 'Meta+Z' : 'Control+Z');
      b.replaceChildren('Undo', make('kbd', 'old-kbd', undoHint()));
      view.note.textContent = `Closed. Undo puts it back as tab ${r.pos}`;
    } else {
      b.className = 'dup-close old-act old-spent';
      b.disabled = true;
      b.replaceChildren('Already closed');
      view.note.textContent = 'Closed elsewhere, nothing to undo';
    }
  };

  /**
   * Give the row its reopened tab's id and return it to open
   */
  const remap = (to: number): HTMLButtonElement => {
    const hooks = remaps.get(o.block);
    hooks?.delete(r.id);
    map.delete(r.id);
    const t = tick();
    r.id = to;
    if (t) t.dataset.id = String(to);
    map.set(to, 'open');
    hooks?.set(to, remap);
    paint();
    view.remapped?.(to);
    return b;
  };
  let hooks = remaps.get(o.block);
  if (!hooks) remaps.set(o.block, (hooks = new Map()));
  hooks.set(r.id, remap);

  /**
   * Act on the row: close or persist an open tab, or undo what was done
   */
  const act = async (persist: boolean): Promise<void> => {
    const st = map.get(r.id) ?? 'open';
    if (st !== 'open' && st !== 'closed' && st !== 'persisted') return;
    b.disabled = true;
    try {
      if (st === 'open' && persist) {
        if (await o.onPersist(r.id, true, false)) map.set(r.id, 'persisted');
        else if (!(await chrome.tabs.get(r.id).then(() => true, () => false))) map.set(r.id, 'gone');
      } else if (st === 'open') {
        const closed = await o.onClose(r.id);
        map.set(r.id, closed.length ? 'closed' : 'gone');
      } else if (st === 'persisted') {
        if (await o.onPersist(r.id, false, true)) map.set(r.id, 'open');
      } else {
        const to = await o.onUndo(r.id);
        if (to === null) map.set(r.id, 'gone');
        else remap(to);
      }
      markOldDirty(o.block);
    } catch {
      // the caller has already reported the failure; leave the row as it was
    }
    paint();
    view.changed();
    b.focus({ preventScroll: true });
  };
  b.addEventListener('click', (e) => void act(e.altKey));
  b.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.altKey || (map.get(r.id) ?? 'open') !== 'open') return;
    e.preventDefault();
    void act(true);
  });
  paint();
  return b;
}

/**
 * Re-sync once after changes, then focus the element the caller names
 */
function settle(o: OldShared, focusSelectors: string[], refocus: HTMLElement | null | undefined): void {
  if (dirtyBlocks.delete(o.block) && o.onSettle) {
    o.onSettle(focusSelectors);
    return;
  }
  refocus?.focus();
}

/**
 * Wire the gauge's due-to-close ticks to a single-tab popover
 */
export function attachOldPopover(o: OldPopoverOptions): void {
  const signal = ownSignal(o.block);
  let open: { id: number; pinned: boolean } | null = null;
  let layer: HTMLElement | null = null;
  /**
   * The gauge tick for a tab id
   */
  const tick = (id: number) => o.gauge.querySelector<HTMLElement>(`[data-id="${id}"]`);

  /**
   * Remove the popover and restore the gauge
   */
  function shut(refocus = false, sync = true): void {
    const was = open;
    open = null;
    layer?.remove();
    layer = null;
    o.block.classList.remove('old-open');
    o.gauge.classList.remove('focusing');
    o.gauge.querySelectorAll('.hl').forEach((n) => n.classList.remove('hl'));
    document.body.style.minHeight = '';
    remaps.delete(o.block);
    if (!was) return;
    if (sync) settle(o, refocus ? ['.legend button.g-close', '.gauge button.g-close:not(:disabled)'] : [], refocus ? tick(was.id) : null);
    else if (refocus) tick(was.id)?.focus();
  }

  /**
   * Open the popover for one due tab
   */
  function show(id: number, pinned: boolean, focus: boolean): void {
    const r = o.rows.find((x) => x.id === id);
    const t = tick(id);
    if (!r || !t) return;
    shutOthers(o.block);
    open = { id, pinned };
    o.block.classList.add('old-open');
    o.gauge.classList.add('focusing');
    t.classList.add('hl');

    const br = o.block.getBoundingClientRect();
    const gb = o.gauge.getBoundingClientRect().bottom - br.top;
    const tr = t.getBoundingClientRect();
    const x = tr.left + tr.width / 2 - br.left;
    const w = Math.min(br.width - 32, 280);
    const left = Math.max(16, Math.min(x - w / 2, br.width - 16 - w));

    layer = make('div', 'dup-layer');
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const stem = document.createElementNS(NS, 'path');
    stem.setAttribute('d', `M${x} ${gb + 3}V${gb + 16}`);
    stem.setAttribute('class', 'g-close');
    svg.append(stem);

    const pop = make('div', 'dup-pop old-pop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', `Old tab ${r.pos}: ${r.title}`);
    pop.style.left = `${left}px`;
    pop.style.top = `${gb + 21}px`;
    pop.style.width = `${w}px`;
    const arrow = make('span', 'dup-arrow');
    arrow.style.setProperty('--ax', `${x - left}px`);
    const title = make('div', 'dup-title', r.title);
    const note = make('div', 'old-note');
    note.setAttribute('aria-live', 'polite');
    const dates = make('dl', 'old-dates');
    dates.append(
      make('dt', '', 'Last used:'),
      make('dd', '', usedText(r, o.now)),
      make('dt', '', 'Opened:'),
      make('dd', '', openedText(r, o.now)),
    );
    const act = makeAction(o, r, {
      title,
      note,
      idle: '',
      changed: () => {
        if (open) open.pinned = true;
      },
      remapped: (to) => {
        if (open) open.id = to;
      },
    });
    const head = make('div', 'old-head');
    head.append(title, make('div', 'old-sub', subLine(r)));
    pop.append(arrow, withIcon(head, r.url), dates, note, act);
    layer.append(svg, pop);
    o.block.append(layer);
    fitBody(pop);
    if (focus) act.focus();
  }

  o.block.addEventListener(SHUT, () => shut(false, false), { signal });
  o.gauge.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button.g-close[data-id]');
    if (b) show(Number(b.dataset.id), true, e.detail === 0);
  }, { signal });
  o.gauge.addEventListener('pointerover', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button.g-close[data-id]');
    if (!b || open?.pinned || open?.id === Number(b.dataset.id)) return;
    if (o.block.classList.contains('dup-list-open') || o.block.classList.contains('old-list-open') || o.block.classList.contains('persist-list-open')) return;
    show(Number(b.dataset.id), false, false);
  }, { signal });
  o.block.addEventListener('pointerleave', () => { if (open && !open.pinned) shut(); }, { signal });
  o.block.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      shut(true);
    }
  }, { signal });
  document.addEventListener('pointerdown', (e) => {
    if (open?.pinned && !o.block.contains(e.target as Node)) shut();
  }, { signal });
}

/**
 * Wire the legend's due-to-close entry to a list of every due tab
 */
export function attachOldList(o: OldListOptions): void {
  const signal = ownSignal(o.block);
  let pop: HTMLElement | null = null;
  /**
   * The gauge tick for a tab id
   */
  const tick = (id: number) => o.gauge.querySelector<HTMLElement>(`[data-id="${id}"]`);

  /**
   * Remove the list and restore the legend entry
   */
  function shut(refocus = false, sync = true): void {
    if (!pop) return;
    pop.remove();
    pop = null;
    o.button.setAttribute('aria-expanded', 'false');
    o.button.removeAttribute('aria-controls');
    remaps.delete(o.block);
    o.block.classList.remove('old-list-open');
    o.gauge.classList.remove('focusing');
    o.gauge.querySelectorAll('.hl, .old-keep').forEach((n) => n.classList.remove('hl', 'old-keep'));
    document.body.style.minHeight = '';
    if (sync) settle(o, refocus ? ['.legend button.g-close'] : [], refocus ? o.button : null);
    else if (refocus) o.button.focus();
  }

  /**
   * Open the list under the legend entry
   */
  function show(focus: boolean): void {
    shutOthers(o.block);
    const map = stateMap(o.block);
    const br = o.block.getBoundingClientRect();
    const bb = o.button.getBoundingClientRect();
    pop = make('div', 'dup-pop dup-list old-list');
    pop.id = 'old-list';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Old tabs');
    pop.style.left = '16px';
    pop.style.top = `${bb.bottom - br.top + 10}px`;
    pop.style.width = `${br.width - 32}px`;
    const arrow = make('span', 'dup-arrow');
    arrow.style.setProperty('--ax', `${bb.left + 4 - br.left - 16}px`);

    const all = make('button', 'dup-close dup-all g-close');
    all.type = 'button';
    /**
     * Update the Close all label to the rows still open
     */
    const syncAll = (): void => {
      const left = o.rows.filter((r) => (map.get(r.id) ?? 'open') === 'open').length;
      all.hidden = left === 0;
      all.replaceChildren(make('span', 'dup-sw'), `Close all ${left}`);
    };
    /**
     * Mark every still-open due tab as about to close
     */
    const lightAll = (on: boolean): void => {
      o.gauge.classList.toggle('focusing', true);
      for (const r of o.rows) {
        const open = (map.get(r.id) ?? 'open') === 'open';
        tick(r.id)?.classList.toggle('hl', on && open);
        tick(r.id)?.classList.toggle('dying', on && open);
      }
    };
    all.addEventListener('mouseenter', () => lightAll(true));
    all.addEventListener('mouseleave', () => lightAll(false));
    all.addEventListener('focus', () => lightAll(engaged(all)));
    all.addEventListener('blur', () => lightAll(false));
    all.addEventListener('click', () => o.onCloseAll());
    const bar = make('div', 'dup-allbar');
    bar.append(make('span', '', `Unused for ${o.days} day${o.days === 1 ? '' : 's'} or more`), all);
    pop.append(arrow, bar);

    const list = make('div', 'old-rows');
    for (const r of o.rows) {
      const row = make('div', 'old-row');
      row.dataset.row = String(r.id);
      const main = make('div', 'old-main');
      const title = make('div', 'old-t', r.title);
      const note = make('div', 'old-used');
      note.setAttribute('aria-live', 'polite');
      const idle = usedLine(r, o.now);
      note.textContent = idle;
      main.append(title, make('div', 'old-sub', subLine(r)), note);
      const act = makeAction(o, r, { title, note, idle, changed: syncAll });
      row.append(withIcon(main, r.url), act);
      /**
       * Outline this row's tick while the row is hovered or keyboard-focused
       */
      const light = (on: boolean): void => {
        tick(r.id)?.classList.toggle('hl', on);
      };
      row.addEventListener('mouseenter', () => light(true));
      row.addEventListener('mouseleave', () => light(false));
      row.addEventListener('focusin', (e) => light((e.target as Element).matches(':focus-visible')));
      row.addEventListener('focusout', () => light(false));
      list.append(row);
    }
    pop.append(list);
    syncAll();
    o.gauge.classList.add('focusing');
    o.rows.forEach((r) => tick(r.id)?.classList.add('old-keep'));
    o.button.setAttribute('aria-expanded', 'true');
    o.button.setAttribute('aria-controls', 'old-list');
    o.block.classList.add('old-list-open');
    o.block.append(pop);
    fitBody(pop);
    if (focus) pop.querySelector<HTMLButtonElement>('.old-row button')?.focus();
  }

  o.button.setAttribute('aria-expanded', 'false');
  o.block.addEventListener(SHUT, () => shut(false, false), { signal });
  o.button.addEventListener('click', (e) => {
    if (pop) shut();
    else show(e.detail === 0);
  }, { signal });
  o.block.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && pop) {
      e.preventDefault();
      shut(true);
    }
  }, { signal });
  document.addEventListener('pointerdown', (e) => {
    if (pop && !o.block.contains(e.target as Node)) shut();
  }, { signal });
}
