import { describe, it, expect } from 'vitest';
import {
  normalizeUrl,
  scoreUrlSets,
  bestUrlMatch,
  URL_MATCH_THRESHOLD,
  URL_MATCH_MIN_SHARED,
} from '../../src/lib/match';

describe('normalizeUrl', () => {
  it('returns null for falsy / blank input', () => {
    expect(normalizeUrl('')).toBeNull();
    expect(normalizeUrl('   ')).toBeNull();
  });

  it('returns null for about:blank and new-tab pages', () => {
    expect(normalizeUrl('about:blank')).toBeNull();
    expect(normalizeUrl('chrome://newtab/')).toBeNull();
    expect(normalizeUrl('chrome://new-tab-page/')).toBeNull();
    expect(normalizeUrl('edge://newtab/')).toBeNull();
    expect(normalizeUrl('CHROME://NEWTAB/')).toBeNull();
  });

  it('drops the fragment', () => {
    expect(normalizeUrl('https://example.com/path#section')).toBe('https://example.com/path');
  });

  it('lowercases the origin but keeps path case', () => {
    expect(normalizeUrl('HTTPS://Example.COM/Path')).toBe('https://example.com/Path');
  });

  it('keeps the query string', () => {
    expect(normalizeUrl('https://example.com/p?q=1')).toBe('https://example.com/p?q=1');
  });

  it('strips a lone trailing slash on the path', () => {
    expect(normalizeUrl('https://example.com/path/')).toBe('https://example.com/path');
  });

  it('treats root with and without trailing slash equivalently', () => {
    expect(normalizeUrl('https://example.com/')).toBe(normalizeUrl('https://example.com'));
  });

  it('falls back to the lowercased trimmed string on parse failure', () => {
    expect(normalizeUrl('  Not A Url  ')).toBe('not a url');
  });

  it('distinguishes opaque-origin chrome:// pages from each other', () => {
    const ext = normalizeUrl('chrome://extensions');
    const set = normalizeUrl('chrome://settings');
    const hist = normalizeUrl('chrome://history');
    expect(ext).not.toBeNull();
    expect(set).not.toBeNull();
    expect(hist).not.toBeNull();
    expect(ext).not.toBe(set);
    expect(ext).not.toBe(hist);
    expect(set).not.toBe(hist);
  });

  it('does not treat chrome://newtaba/ as a new-tab page', () => {
    expect(normalizeUrl('chrome://newtaba/x')).not.toBeNull();
  });
});

describe('scoreUrlSets', () => {
  it('returns zero for two empty sets', () => {
    expect(scoreUrlSets([], [])).toEqual({ jaccard: 0, shared: 0 });
  });

  it('returns zero when only one side has urls', () => {
    expect(scoreUrlSets(['https://a/1'], [])).toEqual({ jaccard: 0, shared: 0 });
  });

  it('computes shared and jaccard', () => {
    // a = {1,2,3}, b = {2,3,4} -> shared 2, union 4 -> 0.5
    const r = scoreUrlSets(
      ['https://x/1', 'https://x/2', 'https://x/3'],
      ['https://x/2', 'https://x/3', 'https://x/4'],
    );
    expect(r).toEqual({ jaccard: 0.5, shared: 2 });
  });

  it('de-duplicates and normalises before comparing', () => {
    const r = scoreUrlSets(
      ['https://x/1', 'https://x/1/', 'https://x/1#a'],
      ['https://x/1'],
    );
    expect(r).toEqual({ jaccard: 1, shared: 1 });
  });

  it('ignores nulls (new-tab / blank) on both sides', () => {
    const r = scoreUrlSets(
      ['about:blank', 'https://x/1', 'chrome://newtab/'],
      ['https://x/1'],
    );
    expect(r).toEqual({ jaccard: 1, shared: 1 });
  });
});

describe('bestUrlMatch', () => {
  const win = ['https://x/1', 'https://x/2', 'https://x/3', 'https://x/4'];

  it('returns null when there are no candidates', () => {
    expect(bestUrlMatch(win, [])).toBeNull();
  });

  it('returns null below the jaccard threshold', () => {
    // window 4 urls, candidate shares 2 but union 6 -> jaccard 0.33 < 0.5
    const c = { id: 'c', urls: ['https://x/1', 'https://x/2', 'https://y/1', 'https://y/2'] };
    expect(bestUrlMatch(win, [c])).toBeNull();
  });

  it('returns null below the min-shared floor even at high jaccard', () => {
    // both sets {1} -> jaccard 1 but shared 1 < 2
    expect(bestUrlMatch(['https://x/1'], [{ id: 'c', urls: ['https://x/1'] }])).toBeNull();
  });

  it('binds a candidate meeting both thresholds', () => {
    const c = { id: 'c', urls: win };
    const r = bestUrlMatch(win, [c]);
    expect(r?.match).toBe(c);
    expect(r?.jaccard).toBe(1);
  });

  it('picks the highest jaccard among candidates', () => {
    const low = { id: 'low', urls: ['https://x/1', 'https://x/2', 'https://z/9'] };
    const high = { id: 'high', urls: win };
    const r = bestUrlMatch(win, [low, high]);
    expect(r?.match).toBe(high);
  });

  it('breaks ties by higher shared count', () => {
    // window {1,2,3,4}. cLow is exactly {1,2}: union 4 -> j 0.5, shared 2.
    // cHigh shares {1,2,3,4} of an 8-url set: union 8 -> j 0.5, shared 4.
    // Equal jaccard; the candidate sharing more URLs wins.
    const cLow = { id: 'low', urls: ['https://x/1', 'https://x/2'] };
    const cHigh = {
      id: 'high',
      urls: [
        'https://x/1',
        'https://x/2',
        'https://x/3',
        'https://x/4',
        'https://o/1',
        'https://o/2',
        'https://o/3',
        'https://o/4',
      ],
    };
    expect(scoreUrlSets(win, cLow.urls)).toEqual({ jaccard: 0.5, shared: 2 });
    expect(scoreUrlSets(win, cHigh.urls)).toEqual({ jaccard: 0.5, shared: 4 });
    expect(bestUrlMatch(win, [cLow, cHigh])?.match).toBe(cHigh);
    // Order-independent: higher-shared wins regardless of input order.
    expect(bestUrlMatch(win, [cHigh, cLow])?.match).toBe(cHigh);
  });

  it('breaks exact ties by input order (stable)', () => {
    const win2 = ['https://x/1', 'https://x/2'];
    const first = { id: 'first', urls: ['https://x/1', 'https://x/2'] };
    const second = { id: 'second', urls: ['https://x/1', 'https://x/2'] };
    const r = bestUrlMatch(win2, [first, second]);
    expect(r?.match).toBe(first);
  });

  it('binds a candidate at exactly the jaccard threshold (>= not >)', () => {
    // window {a,b}, candidate {a,b,c,d} -> shared 2, union 4 -> jaccard exactly 0.5
    const w = ['https://x/a', 'https://x/b'];
    const c = { id: 'c', urls: ['https://x/a', 'https://x/b', 'https://x/c', 'https://x/d'] };
    const r = bestUrlMatch(w, [c]);
    expect(r).not.toBeNull();
    expect(r?.jaccard).toBe(0.5);
  });

  it('exposes the threshold constants', () => {
    expect(URL_MATCH_THRESHOLD).toBe(0.5);
    expect(URL_MATCH_MIN_SHARED).toBe(2);
  });
});
