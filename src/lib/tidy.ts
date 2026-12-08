import { normalizeUrl } from './match';
import type { SettingsState } from './settings';

export const DAY_MS = 86_400_000;

/** The slice of chrome.tabs.Tab that tidying decisions need. */
export interface TabLite {
  id: number;
  index: number;
  url: string;
  title: string;
  pinned: boolean;
  audible: boolean;
  active: boolean;
  discarded: boolean;
  groupId: number;
  lastAccessed?: number;
  openedAt?: number;
  persisted?: boolean;
  persistedAt?: number;
  persistKey?: string;
}

export type TidyCategory = 'active' | 'asleep' | 'close' | 'duplicate';

export interface TidySummary {
  categories: {
    id: number;
    category: TidyCategory;
    title: string;
    url: string;
    lastAccessed?: number;
    openedAt?: number;
    persisted?: boolean;
    persistedAt?: number;
  }[];
  counts: Record<TidyCategory, number> & { persistent: number };
  closeIds: number[];
  /** Ids of every copy of each duplicated page, in tab order */
  groups: number[][];
}

type StaleSettings = Pick<
  SettingsState,
  'staleSleepEnabled' | 'staleSleepDays' | 'staleCloseEnabled' | 'staleCloseDays'
>;

const DRAFT_WORDS = /\b(draft|compose|checkout|unsaved)\b/i;
const EDIT_PATH = /\/(edit|compose)([/?#]|$)/i;

type ListSettings = StaleSettings & Pick<SettingsState, 'staleListEnabled' | 'staleListDays'>;

/**
 * Whether a tab must never be slept or closed automatically
 */
export function isProtected(tab: TabLite): boolean {
  if (tab.pinned || tab.audible || tab.active) return true;
  if (!/^https?:\/\//i.test(tab.url)) return true;
  return DRAFT_WORDS.test(`${tab.title} ${tab.url}`) || EDIT_PATH.test(tab.url);
}

/**
 * Rank a duplicate for keeping: lower sorts first and is the one kept
 */
function keeperOrder(a: TabLite, b: TabLite): number {
  const ap = isProtected(a);
  if (ap !== isProtected(b)) return ap ? -1 : 1;
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  const ag = a.groupId !== -1;
  const bg = b.groupId !== -1;
  if (ag !== bg) return ag ? -1 : 1;
  const diff = (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);
  if (diff !== 0) return diff;
  return a.index - b.index;
}

/**
 * The URL's #fragment, so hash-routed pages of one app stay distinct
 */
function fragmentOf(url: string): string {
  const at = url.indexOf('#');
  return at === -1 ? '' : url.slice(at);
}

/**
 * Group tabs by the page they show, skipping tabs with no comparable URL
 */
function byPage(tabs: TabLite[]): TabLite[][] {
  const groups = new Map<string, TabLite[]>();
  for (const tab of tabs) {
    if (tab.persisted) continue;
    const base = normalizeUrl(tab.url);
    if (!base) continue;
    const key = base + fragmentOf(tab.url);
    const list = groups.get(key) ?? [];
    list.push(tab);
    groups.set(key, list);
  }
  return [...groups.values()];
}

/**
 * Ids of tabs that duplicate another tab's page in the same window and can be closed
 */
export function duplicateIds(tabs: TabLite[]): number[] {
  const out: number[] = [];
  for (const list of byPage(tabs)) {
    if (list.length < 2) continue;
    const [, ...rest] = [...list].sort(keeperOrder);
    for (const tab of rest) {
      if (isProtected(tab)) continue;
      out.push(tab.id);
    }
  }
  return out;
}

/**
 * Every copy of each page that has a closable duplicate, as id lists in tab order
 */
export function duplicateGroups(tabs: TabLite[]): number[][] {
  const dups = new Set(duplicateIds(tabs));
  return byPage(tabs)
    .filter((list) => list.some((t) => dups.has(t.id)))
    .map((list) => [...list].sort((a, b) => a.index - b.index).map((t) => t.id));
}

/** The last-used time a reopened tab had before it was closed, and its own time at reopening */
export interface CarriedAge {
  was: number;
  at: number;
}

/**
 * Give reopened tabs that have not been used since their old last-used time back
 */
export function withCarriedAges(tabs: TabLite[], ages: Record<number, CarriedAge>): TabLite[] {
  return tabs.map((t) => {
    const age = ages[t.id];
    return age && t.lastAccessed === age.at ? { ...t, lastAccessed: age.was } : t;
  });
}

/**
 * Ids of tabs unused long enough to sleep or to close under the stale settings
 */
export function staleIds(
  tabs: TabLite[],
  now: number,
  s: StaleSettings,
): { sleep: number[]; close: number[] } {
  const sleep: number[] = [];
  const close: number[] = [];
  for (const tab of tabs) {
    if (tab.lastAccessed === undefined || isProtected(tab)) continue;
    const idle = now - tab.lastAccessed;
    if (!tab.persisted && s.staleCloseEnabled && idle >= s.staleCloseDays * DAY_MS) close.push(tab.id);
    else if (s.staleSleepEnabled && !tab.discarded && idle >= s.staleSleepDays * DAY_MS) {
      sleep.push(tab.id);
    }
  }
  return { sleep, close };
}

/**
 * Categorise every tab in a window for the popup gauge and list what Tidy would close, including old tabs past the list threshold
 */
export function summarise(
  tabs: TabLite[],
  now: number,
  s: ListSettings,
  inScope: boolean,
): TidySummary {
  const dups = new Set(duplicateIds(tabs));
  const closing = new Set(inScope ? staleIds(tabs, now, s).close : []);
  if (inScope && s.staleListEnabled) {
    for (const tab of tabs) {
      if (tab.lastAccessed === undefined || tab.persisted || isProtected(tab)) continue;
      if (now - tab.lastAccessed >= s.staleListDays * DAY_MS) closing.add(tab.id);
    }
  }
  const counts = { active: 0, asleep: 0, close: 0, duplicate: 0, persistent: 0 };
  const categories = tabs.map((tab) => {
    let category: TidyCategory = 'active';
    if (dups.has(tab.id)) category = 'duplicate';
    else if (closing.has(tab.id)) category = 'close';
    else if (tab.discarded) category = 'asleep';
    counts[category]++;
    if (tab.persisted) counts.persistent++;
    return {
      id: tab.id,
      category,
      title: tab.title,
      url: tab.url,
      lastAccessed: tab.lastAccessed,
      openedAt: tab.openedAt,
      persisted: tab.persisted,
      persistedAt: tab.persistedAt,
    };
  });
  const closeIds = categories
    .filter((c) => c.category === 'duplicate' || c.category === 'close')
    .map((c) => c.id);
  return { categories, counts, closeIds, groups: duplicateGroups(tabs) };
}

/**
 * The tabs Tidy would close, optionally limited to one category
 */
export function closeIdsOf(summary: TidySummary, category?: TidyCategory): number[] {
  if (!category) return summary.closeIds;
  const wanted = new Set(summary.categories.filter((c) => c.category === category).map((c) => c.id));
  return summary.closeIds.filter((id) => wanted.has(id));
}
