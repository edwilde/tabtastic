import { describe, it, expect } from 'vitest';
import { latestSnapshot, snapshotUrls, latestSnapshotUrls } from '../../src/lib/snapshot';
import type { Project, Snapshot, TabSnap } from '../../src/lib/types';

function tab(url: string): TabSnap {
  return { url, title: url };
}

function snap(id: string, takenAt: number, partial: Partial<Snapshot> = {}): Snapshot {
  return {
    id,
    takenAt,
    windowName: '',
    groups: [],
    ungroupedTabs: [],
    ...partial,
  };
}

function project(partial: Partial<Project> = {}): Project {
  return {
    id: 'p',
    name: 'P',
    createdAt: 0,
    autoSlots: { hour: null, day: null, week: null, month: null },
    named: [],
    ...partial,
  };
}

describe('latestSnapshot', () => {
  it('returns null for an empty project', () => {
    expect(latestSnapshot(project())).toBeNull();
  });

  it('picks the newest across auto slots and named', () => {
    const newest = snap('named-new', 500);
    const p = project({
      autoSlots: {
        hour: snap('hour', 100),
        day: snap('day', 200),
        week: null,
        month: snap('month', 300),
      },
      named: [snap('named-old', 50), newest],
    });
    expect(latestSnapshot(p)).toBe(newest);
  });

  it('picks an auto slot when it is newest', () => {
    const newest = snap('week', 999);
    const p = project({
      autoSlots: { hour: snap('hour', 100), day: null, week: newest, month: null },
      named: [snap('named', 200)],
    });
    expect(latestSnapshot(p)).toBe(newest);
  });
});

describe('snapshotUrls', () => {
  it('gathers urls from grouped then ungrouped tabs in order, no de-dup', () => {
    const s = snap('s', 1, {
      groups: [
        { title: 'A', color: 'blue', collapsed: false, tabs: [tab('https://a/1'), tab('https://a/2')] },
        { title: 'B', color: 'red', collapsed: false, tabs: [tab('https://b/1')] },
      ],
      ungroupedTabs: [tab('https://u/1'), tab('https://a/1')],
    });
    expect(snapshotUrls(s)).toEqual([
      'https://a/1',
      'https://a/2',
      'https://b/1',
      'https://u/1',
      'https://a/1',
    ]);
  });

  it('returns [] for a snapshot with no tabs', () => {
    expect(snapshotUrls(snap('s', 1))).toEqual([]);
  });
});

describe('latestSnapshotUrls', () => {
  it('returns [] for an empty project', () => {
    expect(latestSnapshotUrls(project())).toEqual([]);
  });

  it('returns the urls of the newest snapshot', () => {
    const p = project({
      autoSlots: {
        hour: snap('hour', 100, { ungroupedTabs: [tab('https://old/1')] }),
        day: null,
        week: null,
        month: null,
      },
      named: [snap('named', 200, { ungroupedTabs: [tab('https://new/1'), tab('https://new/2')] })],
    });
    expect(latestSnapshotUrls(p)).toEqual(['https://new/1', 'https://new/2']);
  });
});
