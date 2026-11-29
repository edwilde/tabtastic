// Duplicate popover for the window gauge: a bracket under the gauge joins every
// copy of a page, and a popover below it offers to close any one copy. Its
// pointer slides to the copy whose button is hovered or focused.

import type { TidyCategory } from '../lib/tidy';

export interface GaugeCopy {
  id: number;
  /** 1-based position of the tab in its window */
  pos: number;
  title: string;
  category: TidyCategory;
  lastAccessed?: number;
}

export interface DupPopoverOptions {
  block: HTMLElement;
  gauge: HTMLElement;
  groups: number[][];
  copies: Map<number, GaugeCopy>;
  age: (t: number) => string;
  onClose: (ids: number[]) => void;
}

const NS = 'http://www.w3.org/2000/svg';
const listeners = new WeakMap<HTMLElement, AbortController>();

/**
 * Create an element with a class and optional text
 */
function make<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/**
 * Remove any popover wiring and open state from the block
 */
export function detachDupPopover(block: HTMLElement): void {
  listeners.get(block)?.abort();
  listeners.delete(block);
  block.classList.remove('dup-open');
  document.body.style.minHeight = '';
}

/**
 * Wire the gauge's duplicate ticks to the popover, replacing any earlier wiring on the block
 */
export function attachDupPopover(o: DupPopoverOptions): void {
  detachDupPopover(o.block);
  const ctl = new AbortController();
  listeners.set(o.block, ctl);
  const signal = ctl.signal;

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
    shut();
    open = { id, pinned };
    const copies = group.map((g) => o.copies.get(g)).filter((c): c is GaugeCopy => !!c);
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

    const acts = make('div', 'dup-acts');
    for (const c of copies) {
      const wrap = make('div', 'dup-copy');
      wrap.dataset.copy = String(c.id);
      const b = make('button', `dup-close g-${c.category}`);
      b.type = 'button';
      b.append(make('span', 'dup-sw'), `Close tab ${c.pos}`);
      b.addEventListener('mouseenter', () => { mark(c.id, true); slide(c); });
      b.addEventListener('mouseleave', () => { mark(c.id, false); slide(null); });
      b.addEventListener('focus', () => { if (b.matches(':focus-visible')) mark(c.id, true); slide(c); });
      b.addEventListener('blur', () => { mark(c.id, false); slide(null); });
      b.addEventListener('click', () => o.onClose([c.id]));
      wrap.append(b);
      if (c.lastAccessed !== undefined) wrap.append(make('span', 'dup-age', o.age(c.lastAccessed)));
      acts.append(wrap);
    }
    pop.append(arrow, make('div', 'dup-title', current.title), acts);
    layer.append(svg, pop);
    o.block.append(layer);
    slide(null);

    const bottom = pop.getBoundingClientRect().bottom + window.scrollY + 12;
    if (bottom > document.documentElement.scrollHeight) document.body.style.minHeight = `${bottom}px`;
    if (focus) pop.querySelector<HTMLButtonElement>(`[data-copy="${id}"] button`)?.focus();
  }

  o.gauge.addEventListener('click', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-id]');
    if (b) show(Number(b.dataset.id), true, e.detail === 0);
  }, { signal });
  o.gauge.addEventListener('pointerover', (e) => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button[data-id]');
    if (!b || open?.pinned || open?.id === Number(b.dataset.id)) return;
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
