/**
 * Auto-bind a restored window to its project by comparing the window's live
 * tab URLs against each project's latest-snapshot URLs. Pure, no I/O.
 *
 * A window qualifies for a project only when the two URL sets share enough
 * tabs: both `URL_MATCH_MIN_SHARED` (absolute overlap, so two near-empty sets
 * can't match on a single shared new-tab page) and `URL_MATCH_THRESHOLD`
 * (Jaccard, so the overlap is a real majority, not a coincidental crumb).
 */

/** Minimum Jaccard similarity for a window/project URL-set match. */
export const URL_MATCH_THRESHOLD = 0.5;
/** Minimum number of shared URLs for a window/project match. */
export const URL_MATCH_MIN_SHARED = 2;

// New-tab pages carry no project signal — every fresh window has one.
// Anchored so that e.g. `chrome://newtaba/` is NOT treated as a new-tab page.
const NEW_TAB_PREFIXES = ['chrome://newtab', 'chrome://new-tab-page', 'edge://newtab'];

function isNewTabUrl(lower: string): boolean {
  return NEW_TAB_PREFIXES.some((p) => lower === p || lower.startsWith(p + '/'));
}

/**
 * Canonicalise a URL for set comparison. Returns `null` for URLs that carry no
 * project signal (falsy, `about:blank`, any new-tab page). Otherwise lowercases
 * the origin, drops the `#fragment`, keeps path + query, and strips a lone
 * trailing `/` from the path. Never throws: on parse failure it falls back to
 * the lowercased, trimmed input.
 */
export function normalizeUrl(raw: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'about:blank') return null;
  if (isNewTabUrl(lower)) return null;

  try {
    const u = new URL(trimmed);
    // Build the normalised prefix from protocol + host rather than u.origin,
    // which is the opaque string "null" for schemes like chrome://, file://, etc.
    // That would make chrome://extensions and chrome://settings indistinguishable.
    const prefix = `${u.protocol.toLowerCase()}//${u.host.toLowerCase()}`;
    let path = u.pathname;
    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
    return `${prefix}${path}${u.search}`;
  } catch {
    return lower;
  }
}

/**
 * Overlap between two URL lists. Each list is normalised and de-duplicated into
 * a Set (nulls dropped). `shared` is the intersection size; `jaccard` is
 * shared / union. An empty union yields `{ jaccard: 0, shared: 0 }`.
 */
export function scoreUrlSets(a: string[], b: string[]): { jaccard: number; shared: number } {
  const setA = toNormalizedSet(a);
  const setB = toNormalizedSet(b);
  let shared = 0;
  for (const url of setA) {
    if (setB.has(url)) shared += 1;
  }
  const union = setA.size + setB.size - shared;
  if (union === 0) return { jaccard: 0, shared: 0 };
  return { jaccard: shared / union, shared };
}

function toNormalizedSet(urls: string[]): Set<string> {
  const set = new Set<string>();
  for (const raw of urls) {
    const n = normalizeUrl(raw);
    if (n !== null) set.add(n);
  }
  return set;
}

/**
 * Best candidate for a window's URLs: the highest-Jaccard candidate that meets
 * BOTH `URL_MATCH_MIN_SHARED` and `URL_MATCH_THRESHOLD`. Ties break by higher
 * `shared`, then by input order (stable). `null` when none qualify.
 */
export function bestUrlMatch<T extends { urls: string[] }>(
  windowUrls: string[],
  candidates: T[],
): { match: T; jaccard: number } | null {
  let best: { match: T; jaccard: number; shared: number } | null = null;
  for (const candidate of candidates) {
    const { jaccard, shared } = scoreUrlSets(windowUrls, candidate.urls);
    if (shared < URL_MATCH_MIN_SHARED || jaccard < URL_MATCH_THRESHOLD) continue;
    if (best === null || jaccard > best.jaccard || (jaccard === best.jaccard && shared > best.shared)) {
      best = { match: candidate, jaccard, shared };
    }
  }
  return best ? { match: best.match, jaccard: best.jaccard } : null;
}
