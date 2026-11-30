import { closeTabsIn, reopenTabs, tidyWindow, windowSummary } from '../tidy';
import type {
  CloseTabsRequest,
  GetTidySummaryRequest,
  ReopenTabsRequest,
  TidyWindowRequest,
} from '../../lib/messages';

type Req = GetTidySummaryRequest | TidyWindowRequest | CloseTabsRequest | ReopenTabsRequest;
const TYPES = new Set(['getTidySummary', 'tidyWindow', 'closeTabs', 'reopenTabs']);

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
      } else {
        await reopenTabs(msg.windowId, msg.tabs);
        sendResponse({ ok: true });
      }
    } catch (e) {
      sendResponse({ ok: false, error: (e as Error).message });
    }
  })();
  return true;
});
