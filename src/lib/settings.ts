import type { BrowserApi } from './browser';

const KEY = 'settings';

export interface SettingsState {
  autoIdentify: boolean;
}

export const DEFAULT_SETTINGS: SettingsState = { autoIdentify: true };

type SettingsDeps = Pick<BrowserApi, 'storageGet' | 'storageSet'>;

export function createSettings(browser: SettingsDeps): {
  read(): Promise<SettingsState>;
  write(patch: Partial<SettingsState>): Promise<void>;
} {
  async function read(): Promise<SettingsState> {
    const stored = await browser.storageGet<Partial<SettingsState>>(KEY);
    return { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
  }

  async function write(patch: Partial<SettingsState>): Promise<void> {
    await browser.storageSet(KEY, { ...(await read()), ...patch });
  }

  return { read, write };
}
