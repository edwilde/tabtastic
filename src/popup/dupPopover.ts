// Duplicate choosers for the window gauge. Clicking a duplicate tick opens a
// popover joined to every copy of that page by a bracket under the gauge; the
// "N duplicates" legend entry opens a list of every duplicated page. Both offer
// a Close button per copy.

import { faviconUrl } from '../lib/favicon';
import type { TidyCategory } from '../lib/tidy';
import { bindClose, labelPair } from './persist';

export interface GaugeCopy {
  id: number;
  /** 1-based position of the tab in its window */
  pos: number;
  title: string;
  url?: string;
  category: TidyCategory;
  lastAccessed?: number;
}

interface DupShared {
  block: HTMLElement;
  gauge: HTMLElement;
  groups: number[][];
  copies: Map<number, GaugeCopy>;
  age: (t: number) => string;
  onClose: (ids: number[]) => void;
  /** Persist one copy so it is never listed as a duplicate or old again */
  onPersist: (id: number) => void;
}

export type DupPopoverOptions = DupShared;

export interface DupListOptions extends DupShared {
  /** The legend entry that opens the list */
  button: HTMLButtonElement;
  /** Close every spare copy, keeping one of each page */
  onCloseAll: () => void;
}

const NS = 'http://www.w3.org/2000/svg';
export const SHUT = 'dup:shut';
const listeners = new WeakMap<HTMLElement, AbortController>();

/**
 * Create an element with a class and optional text
 */
export function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/**
 * Put the page's favicon before a title element, returning the pair
 */
export function withIcon(title: HTMLElement, url = ''): HTMLElement {
  const img = make('img', 'fav');
  img.src = faviconUrl(chrome.runtime.getURL('/'), url);
  img.alt = '';
  img.width = 16;
  img.height = 16;
  img.decoding = 'async';
  const row = make('div', 'fav-row');
  row.append(img, title);
  return row;
}

/**
 * The abort signal for every listener wired to this block
 */
export function signalFor(block: HTMLElement): AbortSignal {
  let ctl = listeners.get(block);
  if (!ctl) {
    ctl = new AbortController();
    listeners.set(block, ctl);
  }
  return ctl.signal;
}

/**
 * Remove any popover wiring and open state from the block
 */
export function detachDupPopover(block: HTMLElement): void {
  listeners.get(block)?.abort();
  listeners.delete(block);
  block.classList.remove('dup-open', 'dup-list-open', 'persist-list-open');
  document.body.style.minHeight = '';
}

/**
 * Close whichever duplicate chooser is open on the block
 */
export function shutOthers(block: HTMLElement): void {
  block.dispatchEvent(new Event(SHUT));
}

/**
 * Grow the page so a popover hanging below the fold can be scrolled to
 */
export function fitBody(pop: HTMLElement): void {
  const bottom = pop.getBoundingClientRect().bottom + window.scrollY + 12;
  if (bottom > document.documentElement.scrollHeight) document.body.style.minHeight = `${bottom}px`;
}

/**
 * Build a Close button and last-used age for each copy of a page
 */
function copyRows(
  copies: GaugeCopy[],
  o: DupShared,
  hover: (c: GaugeCopy, on: boolean, b: HTMLButtonElement) => void,
): HTMLElement {
  const acts = make('div', 'dup-acts');
  for (const c of copies) {
    const wrap = make('div', 'dup-copy');
    wrap.dataset.copy = String(c.id);
    const b = make('button', `dup-close g-${c.category}`);
    b.type = 'button';
    b.append(make('span', 'dup-sw'), labelPair(`Close tab ${c.pos}`, `Persist tab ${c.pos}`));
    b.addEventListener('mouseenter', () => hover(c, true, b));
    b.addEventListener('mouseleave', () => hover(c, false, b));
    b.addEventListener('focus', () => hover(c, true, b));
    b.addEventListener('blur', () => hover(c, false, b));
    bindClose(b, () => o.onClose([c.id]), () => o.onPersist(c.id));
    wrap.append(b);
    if (c.lastAccessed !== undefined) wrap.append(make('span', 'dup-age', o.age(c.lastAccessed)));
    acts.append(wrap);
  }
  return acts;
}

/**
 * The copies of one group that the window summary still knows about
 */
function copiesOf(group: number[], o: DupShared): GaugeCopy[] {
  return group.map((g) => o.copies.get(g)).filter((c): c is GaugeCopy => !!c);
}

/**
 * Whether a Close button is hovered or has keyboard focus
 */
export function engaged(b: HTMLButtonElement): boolean {
  return b.matches(':hover') || b.matches(':focus-visible');
}

/**
 * Wire the gauge's duplicate ticks to the bracket popover
 */
export function attachDupPopover(o: DupPopoverOptions): void {
  const signal = signalFor(o.block);
  const groupOf = new Map<number, number[]>();
  for (const g of o.groups) for (const id of g) groupOf.set(id, g);
  let open: { id: number; pinned: boolean } | null = null;
  let layer: HTMLElement | null = null;
  const tick = (id: number) => o.gauge.querySelector<HTMLElement>(`[data-id="${id}"]`);

  /**
   * Mark one copy as about to close on its tick, leg and button
   */
  function mark(id: number, on: boolean): void {
    tick(id)?.classList.toggle('dying', on);
    layer?.querySelectorAll(`[data-copy="${id}"]`).forEach((n) => n.classList.toggle('dying', on));
  }

  /**
   * Remove the popover and restore the gauge
   */
  function shut(refocus = false): void {
    const was = open;
    open = null;
    layer?.remove();
    layer = null;
    o.block.classList.remove('dup-open');
    o.gauge.classList.remove('focusing');
    o.gauge.querySelectorAll('.hl').forEach((n) => n.classList.remove('hl', 'dying'));
    document.body.style.minHeight = '';
    if (refocus && was) tick(was.id)?.focus();
  }

  /**
   * Open the popover for the group holding this tab
   */
  function show(id: number, pinned: boolean, focus: boolean): void {
    const group = groupOf.get(id);
    if (!group) return;
    shutOthers(o.block);
    open = { id, pinned };
    const copies = copiesOf(group, o);
    const current = o.copies.get(id)!;
    o.block.classList.add('dup-open');
    o.gauge.classList.add('focusing');
    copies.forEach((c) => tick(c.id)?.classList.add('hl'));

    const br = o.block.getBoundingClientRect();
    const gb = o.gauge.getBoundingClientRect().bottom - br.top;
    const xs = copies.map((c) => {
      const r = tick(c.id)!.getBoundingClientRect();
      return r.left + r.width / 2 - br.left;
    });
    const bar = gb + 9;
    const lo = Math.min(...xs);
    const hi = Math.max(...xs);
    const w = Math.min(br.width - 32, 300);
    const left = Math.max(16, Math.min((lo + hi) / 2 - w / 2, br.width - 16 - w));

    layer = make('div', 'dup-layer');
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const path = (d: string, cls: string, copy?: number) => {
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('class', cls);
      if (copy !== undefined) p.dataset.copy = String(copy);
      svg.append(p);
      return p;
    };
    path(`M${lo} ${bar}H${hi}`, 'dup-bar');
    copies.forEach((c, i) => path(`M${xs[i]} ${gb + 3}V${bar}`, `g-${c.category}`, c.id));
    const ext = path('', '');

    const pop = make('div', 'dup-pop');
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', `${copies.length} copies of ${current.title}`);
    pop.style.left = `${left}px`;
    pop.style.top = `${gb + 21}px`;
    pop.style.width = `${w}px`;
    const arrow = make('span', 'dup-arrow');

    /**
     * Point the arrow and its stem at a copy, or at the clicked tab when none
     */
    const slide = (c: GaugeCopy | null) => {
      const k = c ?? current;
      const x = xs[copies.indexOf(k)] ?? lo;
      arrow.style.setProperty('--ax', `${x - left}px`);
      ext.setAttribute('d', `M${x} ${bar}V${gb + 16}`);
      ext.setAttribute('class', `g-${k.category}`);
    };

    const acts = copyRows(copies, o, (c, on, b) => {
      mark(c.id, on && engaged(b));
      slide(on ? c : null);
    });
    pop.append(arrow, withIcon(make('div', 'dup-title', current.title), current.url), acts);
    layer.append(svg, pop);
    o.block.append(layer);
    slide(null);
    fitBody(pop);
    if (focus) pop.querySelector<HTMLButtonElement>(`[data-copy="${id}"] button`)?.focus();
  }

  o.block.addEventListener(SHUT, () => { if (open) shut(); }, { signal });
  o.gauge.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-id]');
    if (b) show(Number(b.dataset.id), true, e.detail === 0);
  }, { signal });
  o.gauge.addEventListener('pointerover', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-id]');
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
 * Wire the legend's duplicates entry to a list of every duplicated page
 */
export function attachDupList(o: DupListOptions): void {
  const signal = signalFor(o.block);
  let pop: HTMLElement | null = null;
  const tick = (id: number) => o.gauge.querySelector<HTMLElement>(`[data-id="${id}"]`);

  /**
   * Remove the list and restore the legend entry
   */
  function shut(refocus = false): void {
    if (!pop) return;
    pop.remove();
    pop = null;
    o.button.setAttribute('aria-expanded', 'false');
    o.block.classList.remove('dup-list-open');
    o.gauge.classList.remove('focusing');
    o.gauge.querySelectorAll('.hl').forEach((n) => n.classList.remove('hl', 'dying'));
    document.body.style.minHeight = '';
    if (refocus) o.button.focus();
  }

  /**
   * Open the list under the legend entry
   */
  function show(focus: boolean): void {
    shutOthers(o.block);
    const br = o.block.getBoundingClientRect();
    const bb = o.button.getBoundingClientRect();
    pop = make('div', 'dup-pop dup-list');
    pop.id = 'dup-list';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Duplicate pages');
    pop.style.left = '16px';
    pop.style.top = `${bb.bottom - br.top + 10}px`;
    pop.style.width = `${br.width - 32}px`;
    const arrow = make('span', 'dup-arrow');
    arrow.style.setProperty('--ax', `${bb.left + 4 - br.left - 16}px`);
    pop.append(arrow);
    const spare = o.groups.flatMap((g) => copiesOf(g, o)).filter((c) => c.category === 'duplicate');
    if (spare.length) {
      const all = make('button', 'dup-close dup-all g-duplicate');
      all.type = 'button';
      all.append(make('span', 'dup-sw'), `Close all ${spare.length}`);
      /**
       * Mark every spare copy as about to close on the gauge and in the list
       */
      const lightAll = (on: boolean) => {
        o.gauge.classList.toggle('focusing', on);
        for (const c of spare) {
          tick(c.id)?.classList.toggle('hl', on);
          tick(c.id)?.classList.toggle('dying', on);
          pop?.querySelector(`[data-copy="${c.id}"]`)?.classList.toggle('dying', on);
        }
      };
      all.addEventListener('mouseenter', () => lightAll(true));
      all.addEventListener('mouseleave', () => lightAll(false));
      all.addEventListener('focus', () => lightAll(engaged(all)));
      all.addEventListener('blur', () => lightAll(false));
      all.addEventListener('click', () => o.onCloseAll());
      const bar = make('div', 'dup-allbar');
      bar.append(make('span', '', 'Keeps one copy of each page'), all);
      pop.append(bar);
    }
    for (const group of o.groups) {
      const copies = copiesOf(group, o);
      if (!copies.length) continue;
      const page = make('div', 'dup-page');
      page.append(
        withIcon(make('div', 'dup-title', copies[0]!.title), copies[0]!.url),
        copyRows(copies, o, (c, on, b) => {
          const t = tick(c.id);
          if (!t) return;
          const lit = on && engaged(b);
          o.gauge.classList.toggle('focusing', lit);
          t.classList.toggle('hl', lit);
          t.classList.toggle('dying', lit);
        }),
      );
      pop.append(page);
    }
    o.button.setAttribute('aria-expanded', 'true');
    o.block.classList.add('dup-list-open');
    o.block.append(pop);
    fitBody(pop);
    if (focus) pop.querySelector<HTMLButtonElement>('button')?.focus();
  }

  o.button.setAttribute('aria-controls', 'dup-list');
  o.button.setAttribute('aria-expanded', 'false');
  o.block.addEventListener(SHUT, () => shut(), { signal });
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
