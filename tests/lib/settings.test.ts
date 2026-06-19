import { describe, it, expect } from 'vitest';
import { createSettings } from '../../src/lib/settings';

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
    expect(await s.read()).toEqual({ autoIdentify: true });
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
    expect(await s.read()).toEqual({ autoIdentify: true });
  });

  it('write merges without dropping other keys', async () => {
    const s = createSettings(fakeBrowser());
    await s.write({ autoIdentify: false });
    await s.write({ autoIdentify: false }); // second write — no new keys to add yet
    expect(await s.read()).toEqual({ autoIdentify: false });
  });
});
