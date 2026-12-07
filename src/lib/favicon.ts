// Addresses for Chrome's cached page favicons, served to the extension under _favicon/.

/**
 * Build the _favicon address for a page, given the extension's base URL
 */
export function faviconUrl(base: string, pageUrl: string, size = 16): string {
  const root = base.endsWith('/') ? base : `${base}/`;
  return `${root}_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=${size}`;
}
