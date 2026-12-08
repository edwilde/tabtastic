import { SWEEP_ALARM, sweep } from '../tidy';
import {
  PERSIST_REATTACH_ALARM,
  PERSIST_REFRESH_ALARM,
  forgetTab,
  inRestore,
  moveMark,
  reattachPersisted,
  recordTab,
  refreshAttached,
  startRestorePeriod,
} from '../persist';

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

/**
 * Schedule a refresh of every persisted record from its live tab, without pushing back one already pending
 */
function scheduleRefresh(): void {
  void chrome.alarms.get(PERSIST_REFRESH_ALARM).then((pending) => {
    if (!pending) void chrome.alarms.create(PERSIST_REFRESH_ALARM, { delayInMinutes: 1 });
  });
}

/**
 * Re-attach persisted marks only while the restore period is open
 */
async function reattachInRestore(): Promise<void> {
  if (await inRestore()) await reattachPersisted();
}

/**
 * Schedule a reattach if the restore period is open
 */
async function scheduleReattachInRestore(): Promise<void> {
  if (await inRestore()) scheduleReattach();
}

/** Set up the sweep alarm, and re-attach marks at once after an extension update or reload */
chrome.runtime.onInstalled.addListener((details) => {
  void ensureAlarm();
  if (details.reason === 'update') void startRestorePeriod().then(() => reattachPersisted());
});
/** Set up the sweep alarm and schedule a reattach once Chrome has restored windows */
chrome.runtime.onStartup.addListener(() => {
  void ensureAlarm();
  void startRestorePeriod().then(scheduleReattach);
});
/** Retry reattaching when a window appears during the restore period */
chrome.windows.onCreated.addListener(() => {
  void scheduleReattachInRestore();
});
/** Run the sweep or the reattach when its alarm fires */
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === SWEEP_ALARM) void sweep();
  if (alarm.name === PERSIST_REATTACH_ALARM) void reattachInRestore();
  if (alarm.name === PERSIST_REFRESH_ALARM) void refreshAttached();
});
/** End a closed tab's mark, keeping the record when its window is closing */
chrome.tabs.onRemoved.addListener((tabId, info) => {
  void forgetTab(tabId, info.isWindowClosing).then(scheduleRefresh);
});
/** Carry the mark to a replacement tab */
chrome.tabs.onReplaced.addListener((added, removed) => {
  void moveMark(removed, added).then(scheduleRefresh);
});
/** Refresh the remembered records when a tab is created */
chrome.tabs.onCreated.addListener(() => scheduleRefresh());
/** Write a persisted tab's new URL at once and schedule a refresh of the rest */
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (!info.url) return;
  void recordTab(tabId);
  scheduleRefresh();
});
/** Refresh the remembered records when a tab moves */
chrome.tabs.onMoved.addListener(() => scheduleRefresh());
