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
  staleListEnabled: boolean;
  staleListDays: number;
  settingsVersion: number;
}

export const SETTINGS_VERSION = 2;

export const DEFAULT_SETTINGS: SettingsState = {
  autoIdentify: true,
  duplicateMode: 'tidy',
  staleSleepEnabled: false,
  staleSleepDays: 3,
  staleCloseEnabled: false,
  staleCloseDays: 14,
  staleScope: 'projects',
  staleListEnabled: true,
  staleListDays: 14,
  settingsVersion: SETTINGS_VERSION,
};

/**
 * Bring a stored settings bag up to the current version, switching auto-close off and listing on once
 */
export function migrateSettings(stored: Partial<SettingsState>): Partial<SettingsState> {
  if ((stored.settingsVersion ?? 1) >= SETTINGS_VERSION) return stored;
  return {
    ...stored,
    staleCloseEnabled: false,
    staleListEnabled: true,
    staleListDays: stored.staleCloseEnabled
      ? (stored.staleCloseDays ?? DEFAULT_SETTINGS.staleCloseDays)
      : DEFAULT_SETTINGS.staleListDays,
    settingsVersion: SETTINGS_VERSION,
  };
}

type SettingsDeps = Pick<BrowserApi, 'storageGet' | 'storageSet'>;

export function createSettings(browser: SettingsDeps): {
  read(): Promise<SettingsState>;
  write(patch: Partial<SettingsState>): Promise<void>;
} {
  async function read(): Promise<SettingsState> {
    const stored = await browser.storageGet<Partial<SettingsState>>(KEY);
    if (!stored) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...migrateSettings(stored) };
  }

  async function write(patch: Partial<SettingsState>): Promise<void> {
    await browser.storageSet(KEY, { ...(await read()), ...patch });
  }

  return { read, write };
}
