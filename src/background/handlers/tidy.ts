import { closeTabsIn, reopenTabs, tidyWindow, windowSummary } from '../tidy';
import { persistTab } from '../persist';
import type {
  CloseTabsRequest,
  GetTidySummaryRequest,
  PersistTabRequest,
  ReopenTabsRequest,
  TidyWindowRequest,
} from '../../lib/messages';

type Req = GetTidySummaryRequest | TidyWindowRequest | CloseTabsRequest | ReopenTabsRequest | PersistTabRequest;
const TYPES = new Set(['getTidySummary', 'tidyWindow', 'closeTabs', 'reopenTabs', 'persistTab']);

chrome.runtime.onMessage.addListener((msg: Req, _sender, sendResponse) => {
  if (!TYPES.has(msg?.type)) return undefined;
  (async () => {
    try {
      if (msg.type === 'getTidySummary') {
        sendResponse({ ok: true, summary: await windowSummary(msg.windowId) });
      } else if (msg.type === 'tidyWindow') {
        sendResponse({ ok: true, closed: await tidyWindow(msg.windowId, msg.category) });
      } else if (msg.type === 'closeTabs') {
        sendResponse({ ok: true, closed: await closeTabsIn(msg.windowId, msg.tabIds) });
      } else if (msg.type === 'persistTab') {
        await persistTab(msg.tabId, msg.on);
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: true, ids: await reopenTabs(msg.windowId, msg.tabs) });
      }
    } catch (e) {
      sendResponse({ ok: false, error: (e as Error).message });
    }
  })();
  return true;
});
