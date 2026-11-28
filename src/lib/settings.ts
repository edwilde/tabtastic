import type { BrowserApi } from './browser';

const KEY = 'settings';

export interface SettingsState {
  autoIdentify: boolean;
  duplicateMode: 'tidy' | 'sweep';
  staleSleepEnabled: boolean;
  staleSleepDays: number;
  staleCloseEnabled: boolean;
  staleCloseDays: number;
  staleScope: 'projects' | 'all';
}

export const DEFAULT_SETTINGS: SettingsState = {
  autoIdentify: true,
  duplicateMode: 'tidy',
  staleSleepEnabled: false,
  staleSleepDays: 3,
  staleCloseEnabled: false,
  staleCloseDays: 14,
  staleScope: 'projects',
};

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
