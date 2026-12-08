// The "N persistent" legend entry opens a list of every persisted tab in the
// window. Release turns into Undo in place.

import { dayLabel, hostOf } from '../lib/oldTabs';
import { SHUT, fitBody, make, shutOthers, signalFor, withIcon } from './dupPopover';
import { undoHint } from './oldPopover';

export interface PersistRow {
  id: number;
  /** 1-based position of the tab in its window */
  pos: number;
  title: string;
  url: string;
  persistedAt?: number;
}

export interface PersistListOptions {
  block: HTMLElement;
  gauge: HTMLElement;
  /** The legend entry that opens the list */
  button: HTMLButtonElement;
  rows: PersistRow[];
  now: number;
  /** Persist or release one tab; `undo` marks reversing an earlier persist or release. Resolves true when it took effect */
  onPersist: (id: number, on: boolean, undo: boolean) => Promise<boolean>;
  /** Re-sync the summary after changes; selectors are tried in order to find what to focus afterwards */
  onSettle?: (focusSelectors: string[]) => void;
}

const hooks = new WeakMap<HTMLElement, Map<number, (on: boolean) => void>>();
const dirty = new WeakSet<HTMLElement>();

/**
 * Whether the persistent list is open on the block
 */
export function persistListOpen(block: HTMLElement): boolean {
  return block.classList.contains('persist-list-open');
}

/**
 * Set a listed tab's row to persisted or released after an undo; false when no row is showing
 */
export function syncPersistRow(block: HTMLElement, id: number, on: boolean): boolean {
  const hook = hooks.get(block)?.get(id);
  hook?.(on);
  if (hook) dirty.add(block);
  return !!hook;
}

/**
 * Wire the legend's persistent entry to a list of every persisted tab
 */
export function attachPersistList(o: PersistListOptions): void {
  const signal = signalFor(o.block);
  const undoKey = undoHint();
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
    hooks.delete(o.block);
    o.button.setAttribute('aria-expanded', 'false');
    o.block.classList.remove('persist-list-open');
    o.gauge.querySelectorAll('.hl').forEach((n) => n.classList.remove('hl'));
    document.body.style.minHeight = '';
    if (sync && dirty.delete(o.block) && o.onSettle) {
      o.onSettle(refocus ? ['.legend button.g-persistent', '.legend button'] : []);
      return;
    }
    dirty.delete(o.block);
    if (refocus) o.button.focus();
  }

  /**
   * Build one row with a Release button that becomes Undo in place
   */
  function buildRow(r: PersistRow): HTMLElement {
    const row = make('div', 'old-row');
    row.dataset.row = String(r.id);
    const main = make('div', 'old-main');
    const host = hostOf(r.url);
    const note = make('div', 'old-used');
    note.setAttribute('aria-live', 'polite');
    const idle = r.persistedAt === undefined ? 'Persisted' : `Persisted ${dayLabel(r.persistedAt, o.now)}`;
    main.append(make('div', 'old-t', r.title), make('div', 'old-sub', host ? `Tab ${r.pos} · ${host}` : `Tab ${r.pos}`), note);
    const b = make('button', 'dup-close old-act old-undo');
    b.type = 'button';
    let persisted = true;
    /**
     * Draw the button and note for the current state
     */
    const paint = (): void => {
      tick(r.id)?.classList.toggle('persisted', persisted);
      b.removeAttribute('aria-label');
      b.removeAttribute('aria-keyshortcuts');
      if (persisted) {
        b.replaceChildren('Release');
        note.textContent = idle;
        return;
      }
      b.setAttribute('aria-label', `Undo release of tab ${r.pos}`);
      b.setAttribute('aria-keyshortcuts', undoKey === '⌘Z' ? 'Meta+Z' : 'Control+Z');
      b.replaceChildren('Undo', make('kbd', 'old-kbd', undoKey));
      note.textContent = 'Released. It can be listed again';
    };
    let hookMap = hooks.get(o.block);
    if (!hookMap) hooks.set(o.block, (hookMap = new Map()));
    hookMap.set(r.id, (on) => {
      persisted = on;
      paint();
    });
    b.addEventListener('click', async () => {
      b.disabled = true;
      try {
        if (await o.onPersist(r.id, !persisted, !persisted)) {
          persisted = !persisted;
          dirty.add(o.block);
        }
      } catch {
        // the caller has already reported the failure; leave the row as it was
      }
      b.disabled = false;
      paint();
      b.focus({ preventScroll: true });
    });
    row.append(withIcon(main, r.url), b);
    row.addEventListener('mouseenter', () => tick(r.id)?.classList.add('hl'));
    row.addEventListener('mouseleave', () => tick(r.id)?.classList.remove('hl'));
    row.addEventListener('focusin', (e) => tick(r.id)?.classList.toggle('hl', (e.target as Element).matches(':focus-visible')));
    row.addEventListener('focusout', () => tick(r.id)?.classList.remove('hl'));
    paint();
    return row;
  }

  /**
   * Open the list under the legend entry
   */
  function show(focus: boolean): void {
    shutOthers(o.block);
    const br = o.block.getBoundingClientRect();
    const bb = o.button.getBoundingClientRect();
    pop = make('div', 'dup-pop dup-list old-list');
    pop.id = 'persist-list';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Persistent tabs');
    pop.style.left = '16px';
    pop.style.top = `${bb.bottom - br.top + 10}px`;
    pop.style.width = `${br.width - 32}px`;
    const arrow = make('span', 'dup-arrow');
    arrow.style.setProperty('--ax', `${bb.left + 4 - br.left - 16}px`);
    const bar = make('div', 'dup-allbar');
    bar.append(make('span', '', 'Never listed as old or duplicate'));
    const list = make('div', 'old-rows');
    list.append(...o.rows.map(buildRow));
    pop.append(arrow, bar, list);
    o.button.setAttribute('aria-expanded', 'true');
    o.block.classList.add('persist-list-open');
    o.block.append(pop);
    fitBody(pop);
    if (focus) pop.querySelector<HTMLButtonElement>('.old-row button')?.focus();
  }

  o.button.setAttribute('aria-haspopup', 'dialog');
  o.button.setAttribute('aria-controls', 'persist-list');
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
