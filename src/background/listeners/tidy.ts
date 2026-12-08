import { SWEEP_ALARM, sweep } from '../tidy';
import { PERSIST_REATTACH_ALARM, forgetTab, moveMark, reattachPersisted, refreshTab } from '../persist';

/**
 * Create the hourly tidy sweep alarm if it is missing
 */
async function ensureAlarm(): Promise<void> {
  if (!(await chrome.alarms.get(SWEEP_ALARM))) {
    await chrome.alarms.create(SWEEP_ALARM, { periodInMinutes: 60, delayInMinutes: 1 });
  }
}

/**
 * Schedule a persisted-tab reattach, replacing any pending one so bursts collapse into one run
 */
function scheduleReattach(): void {
  void chrome.alarms.create(PERSIST_REATTACH_ALARM, { delayInMinutes: 0.5 });
}

/** Set up the sweep alarm, and re-attach marks at once after an extension update or reload */
chrome.runtime.onInstalled.addListener((details) => {
  void ensureAlarm();
  if (details.reason === 'update') void reattachPersisted();
});
/** Set up the sweep alarm and schedule a reattach once Chrome has restored windows */
chrome.runtime.onStartup.addListener(() => {
  void ensureAlarm();
  scheduleReattach();
});
/** Retry reattaching when a window appears */
chrome.windows.onCreated.addListener(() => scheduleReattach());
/** Run the sweep or the reattach when its alarm fires */
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SWEEP_ALARM) void sweep();
  if (alarm.name === PERSIST_REATTACH_ALARM) void reattachPersisted();
});
/** End a closed tab's mark, keeping the record when its window is closing */
chrome.tabs.onRemoved.addListener((tabId, info) => {
  void forgetTab(tabId, info.isWindowClosing);
});
/** Carry the mark to a replacement tab */
chrome.tabs.onReplaced.addListener((added, removed) => {
  void moveMark(removed, added);
});
/** Refresh the remembered URL when a persisted tab navigates */
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.url) void refreshTab(tabId);
});
/** Refresh the remembered index when a persisted tab moves */
chrome.tabs.onMoved.addListener((tabId) => {
  void refreshTab(tabId);
});
