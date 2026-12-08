import { describe, it, expect } from 'vitest';
import { createSettings, DEFAULT_SETTINGS, migrateSettings } from '../../src/lib/settings';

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

  /**
   * Check a v1 bag with auto-close on carries its days to listing and switches close off
   */
  it('migrates v1 with auto-close on', async () => {
    const browser = fakeBrowser();
    await browser.storageSet('settings', { staleCloseEnabled: true, staleCloseDays: 30 });
    const got = await createSettings(browser).read();
    expect(got).toMatchObject({ staleCloseEnabled: false, staleListEnabled: true, staleListDays: 30, settingsVersion: 2 });
  });

  /**
   * Check a v1 bag with auto-close off lists at 14 days
   */
  it('migrates v1 with auto-close off', async () => {
    const browser = fakeBrowser();
    await browser.storageSet('settings', { staleCloseEnabled: false, staleCloseDays: 30 });
    const got = await createSettings(browser).read();
    expect(got).toMatchObject({ staleCloseEnabled: false, staleListEnabled: true, staleListDays: 14 });
  });

  /**
   * Check the migration runs once, so a later opt-in to auto-close survives
   */
  it('runs the migration only once', async () => {
    const browser = fakeBrowser();
    await browser.storageSet('settings', { staleCloseEnabled: true, staleCloseDays: 30 });
    const s = createSettings(browser);
    await s.read();
    await s.write({ staleCloseEnabled: true, staleCloseDays: 5, staleListEnabled: false });
    expect(await s.read()).toMatchObject({ staleCloseEnabled: true, staleCloseDays: 5, staleListEnabled: false, staleListDays: 30 });
  });

  /**
   * Check the migration stamps the new settings version
   */
  it('stamps the settings version on a migrated bag', () => {
    expect(migrateSettings({ staleCloseEnabled: true }).settingsVersion).toBe(2);
  });

  /**
   * Check a current-version bag is returned untouched by the migration
   */
  it('leaves a current bag alone', () => {
    const bag = { settingsVersion: 2, staleCloseEnabled: true };
    expect(migrateSettings(bag)).toBe(bag);
  });

  /**
   * Check a fresh install lists at 14 days with auto-close off
   */
  it('fresh install defaults to listing on and auto-close off', async () => {
    expect(await createSettings(fakeBrowser()).read()).toMatchObject({
      staleListEnabled: true,
      staleListDays: 14,
      staleCloseEnabled: false,
      settingsVersion: 2,
    });
  });
});
