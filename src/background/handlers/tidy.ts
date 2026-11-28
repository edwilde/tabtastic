import { reopenTabs, tidyWindow, windowSummary } from '../tidy';
import type { GetTidySummaryRequest, ReopenTabsRequest, TidyWindowRequest } from '../../lib/messages';

type Req = GetTidySummaryRequest | TidyWindowRequest | ReopenTabsRequest;
const TYPES = new Set(['getTidySummary', 'tidyWindow', 'reopenTabs']);

chrome.runtime.onMessage.addListener((msg: Req, _sender, sendResponse) => {
  if (!TYPES.has(msg?.type)) return undefined;
  (async () => {
    try {
      if (msg.type === 'getTidySummary') {
        sendResponse({ ok: true, summary: await windowSummary(msg.windowId) });
      } else if (msg.type === 'tidyWindow') {
        sendResponse({ ok: true, closed: await tidyWindow(msg.windowId) });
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
