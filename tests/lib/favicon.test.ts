import { describe, it, expect } from 'vitest';
import { faviconUrl } from '../../src/lib/favicon';

describe('faviconUrl', () => {
  /**
   * Check the page address is encoded and the size defaults to 16
   */
  it('encodes the page and defaults to 16px', () => {
    expect(faviconUrl('chrome-extension://abc/', 'https://a.example/x?y=1&z=2')).toBe(
      'chrome-extension://abc/_favicon/?pageUrl=https%3A%2F%2Fa.example%2Fx%3Fy%3D1%26z%3D2&size=16',
    );
  });

  /**
   * Check a base without a trailing slash still gets one
   */
  it('adds the slash a base is missing', () => {
    expect(faviconUrl('chrome-extension://abc', 'https://a.example/', 32)).toBe(
      'chrome-extension://abc/_favicon/?pageUrl=https%3A%2F%2Fa.example%2F&size=32',
    );
  });
});
