import { PERSIST_REATTACH_ALARM, SWEEP_ALARM, reattachPersisted, saveRecords, sweep } from '../tidy';
import { persistedKey } from '../../lib/persist';

/**
 * Create the hourly tidy sweep alarm if it is missing
 */
async function ensureAlarm(): Promise<void> {
  if (!(await chrome.alarms.get(SWEEP_ALARM))) {
    await chrome.alarms.create(SWEEP_ALARM, { periodInMinutes: 60, delayInMinutes: 1 });
  }
}

chrome.runtime.onInstalled.addListener(() => void ensureAlarm());
chrome.runtime.onStartup.addListener(() => {
  void ensureAlarm();
  void chrome.alarms.create(PERSIST_REATTACH_ALARM, { delayInMinutes: 0.5 });
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SWEEP_ALARM) void sweep();
  if (alarm.name === PERSIST_REATTACH_ALARM) void reattachPersisted();
});

/**
 * Whether a tab carries a persisted mark
 */
async function isPersisted(tabId: number): Promise<boolean> {
  const key = persistedKey(tabId);
  return typeof (await chrome.storage.session.get(key))[key] === 'number';
}

/**
 * Rewrite the remembered persisted tabs when this tab carries a mark
 */
async function refreshIfPersisted(tabId: number): Promise<void> {
  if (await isPersisted(tabId)) await saveRecords();
}

chrome.tabs.onRemoved.addListener((tabId, info) => {
  void (async () => {
    if (!(await isPersisted(tabId))) return;
    await chrome.storage.session.remove(persistedKey(tabId));
    if (!info.isWindowClosing) await saveRecords();
  })();
});
chrome.tabs.onReplaced.addListener((added, removed) => {
  void (async () => {
    const key = persistedKey(removed);
    const got = (await chrome.storage.session.get(key))[key];
    if (typeof got !== 'number') return;
    await chrome.storage.session.set({ [persistedKey(added)]: got });
    await chrome.storage.session.remove(key);
  })();
});
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.url) void refreshIfPersisted(tabId);
});
chrome.tabs.onMoved.addListener((tabId) => {
  void refreshIfPersisted(tabId);
});
