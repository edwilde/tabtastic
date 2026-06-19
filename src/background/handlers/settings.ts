import { settings } from '../runtime';
import type { GetSettingsRequest, SetSettingsRequest } from '../../lib/messages';

type Req = GetSettingsRequest | SetSettingsRequest;

chrome.runtime.onMessage.addListener((msg: Req, _sender, sendResponse) => {
  if (msg?.type !== 'getSettings' && msg?.type !== 'setSettings') return undefined;
  (async () => {
    try {
      if (msg.type === 'getSettings') {
        sendResponse({ ok: true, settings: await settings.read() });
      } else {
        await settings.write(msg.patch);
        sendResponse({ ok: true, settings: await settings.read() });
      }
    } catch (e) {
      sendResponse({ ok: false, error: (e as Error).message });
    }
  })();
  return true;
});
