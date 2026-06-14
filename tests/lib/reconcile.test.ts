import { describe, it, expect } from 'vitest';
import { planReconcile, type WindowInfo, type ProjectRef } from '../../src/lib/reconcile';

const NONE_W = new Set<number>();
const NONE_P = new Set<string>();

// Four overlapping urls -> Jaccard 1.0, shared 4: well above threshold.
const ACME_URLS = ['https://acme/1', 'https://acme/2', 'https://acme/3', 'https://acme/4'];
const BETA_URLS = ['https://beta/1', 'https://beta/2', 'https://beta/3', 'https://beta/4'];

describe('planReconcile', () => {
  it('binds a window whose urls overlap a project above threshold', () => {
    const p: ProjectRef = { id: 'acme', urls: ACME_URLS };
    const windows: WindowInfo[] = [{ id: 1, urls: ACME_URLS }];
    expect(planReconcile(windows, [p], NONE_W, NONE_P)).toEqual([
      { windowId: 1, projectId: 'acme' },
    ]);
  });

  it('does not bind on weak overlap (below threshold / min-shared)', () => {
    const p: ProjectRef = { id: 'acme', urls: ACME_URLS };
    // Shares only one url -> shared 1 < 2.
    const windows: WindowInfo[] = [{ id: 1, urls: ['https://acme/1', 'https://other/1', 'https://other/2'] }];
    expect(planReconcile(windows, [p], NONE_W, NONE_P)).toEqual([]);
  });

  it('does not bind on zero overlap', () => {
    const p: ProjectRef = { id: 'acme', urls: ACME_URLS };
    const windows: WindowInfo[] = [{ id: 1, urls: ['https://nope/1', 'https://nope/2'] }];
    expect(planReconcile(windows, [p], NONE_W, NONE_P)).toEqual([]);
  });

  it('skips windows that are already bound', () => {
    const p: ProjectRef = { id: 'acme', urls: ACME_URLS };
    const windows: WindowInfo[] = [{ id: 1, urls: ACME_URLS }];
    expect(planReconcile(windows, [p], new Set([1]), NONE_P)).toEqual([]);
  });

  it('skips projects already bound to a live window (first-wins)', () => {
    const p: ProjectRef = { id: 'acme', urls: ACME_URLS };
    const windows: WindowInfo[] = [{ id: 2, urls: ACME_URLS }];
    expect(planReconcile(windows, [p], NONE_W, new Set(['acme']))).toEqual([]);
  });

  it('does not assign one project to two windows in a single pass', () => {
    const p: ProjectRef = { id: 'acme', urls: ACME_URLS };
    const windows: WindowInfo[] = [
      { id: 1, urls: ACME_URLS },
      { id: 2, urls: ACME_URLS },
    ];
    expect(planReconcile(windows, [p], NONE_W, NONE_P)).toEqual([
      { windowId: 1, projectId: 'acme' },
    ]);
  });

  it('binds multiple distinct windows to their respective projects', () => {
    const a: ProjectRef = { id: 'acme', urls: ACME_URLS };
    const b: ProjectRef = { id: 'beta', urls: BETA_URLS };
    const windows: WindowInfo[] = [
      { id: 1, urls: ACME_URLS },
      { id: 2, urls: BETA_URLS },
      { id: 3, urls: ['chrome://newtab/'] },
    ];
    expect(planReconcile(windows, [a, b], NONE_W, NONE_P)).toEqual([
      { windowId: 1, projectId: 'acme' },
      { windowId: 2, projectId: 'beta' },
    ]);
  });

  it('returns nothing when there are no projects', () => {
    const windows: WindowInfo[] = [{ id: 1, urls: ACME_URLS }];
    expect(planReconcile(windows, [], NONE_W, NONE_P)).toEqual([]);
  });
});
