import { describe, it, expect } from 'vitest';
import { createSettings, DEFAULT_SETTINGS } from '../../src/lib/settings';

function fakeBrowser() {
  const store = new Map<string, unknown>();
  return {
    storageGet: async <T>(key: string) => store.get(key) as T | undefined,
    storageSet: async (key: string, value: unknown) => {
      store.set(key, value);
    },
  };
}

describe('settings', () => {
  it('returns default autoIdentify:true when nothing stored', async () => {
    const s = createSettings(fakeBrowser());
    expect((await s.read()).autoIdentify).toBe(true);
  });

  it('write(autoIdentify:false) then read() returns false', async () => {
    const s = createSettings(fakeBrowser());
    await s.write({ autoIdentify: false });
    expect((await s.read()).autoIdentify).toBe(false);
  });

  it('a stored partial {} still yields all defaults', async () => {
    const browser = fakeBrowser();
    await browser.storageSet('settings', {});
    const s = createSettings(browser);
    expect(await s.read()).toEqual(DEFAULT_SETTINGS);
  });

  it('write merges without dropping other keys', async () => {
    const s = createSettings(fakeBrowser());
    await s.write({ autoIdentify: false });
    await s.write({ autoIdentify: false }); // second write — no new keys to add yet
    expect(await s.read()).toEqual({ ...DEFAULT_SETTINGS, autoIdentify: false });
  });

  /**
   * Check a bag stored by an older build gains the tidy defaults, with stale tidying off
   */
  it('an older stored bag gains the tidy defaults with tidying off', async () => {
    const browser = fakeBrowser();
    await browser.storageSet('settings', { autoIdentify: false });
    const got = await createSettings(browser).read();
    expect(got).toMatchObject({
      autoIdentify: false,
      duplicateMode: 'tidy',
      staleSleepEnabled: false,
      staleSleepDays: 3,
      staleCloseEnabled: false,
      staleCloseDays: 14,
      staleScope: 'projects',
    });
  });
});
