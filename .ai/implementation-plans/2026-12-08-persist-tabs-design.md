# Persist tabs: design

**Intent:** some tabs are kept open on purpose. Persisting a tab means it is never listed as old or as a duplicate again, and the hourly sweep never closes it. Space in both dialogs is tight, so persisting takes no extra button.

## Behaviour
- **Trigger:** hold Option (Alt off macOS) and every Close button in the old-tabs list, the old-tab popover, the duplicate popover and the duplicates list reads **Persist**. Option-click, or Option+Enter on a focused Close, persists that tab. Releasing Option, or the popup losing focus, flips the labels back.
- **No visible hint.** Each Close carries a native tooltip (`title="Hold Option to persist"`) and the same text as an accessible description.
- **No width change.** Each button reserves the width of its longer label (Close / Persist, Close tab N / Persist tab N), so swapping labels never moves anything.
- **In place:** a persisted row stays in the open dialog, reading "Persisted. It won't be listed again", with Undo. Cmd/Ctrl+Z undoes it, as it does a close.
- **Persistent count:** the legend under the gauge gains "N persistent". Clicking it opens a list of persisted tabs (favicon, title, tab and host, when persisted) with **Release** on each row. A persisted tab's tick keeps its colour with a dark base line.
- **Scope of the mark: that one tab.** Closing the tab ends it. Other tabs on the same page are unaffected. After a restart the mark is matched back to the restored tab; it can miss if the window changed heavily, and then waits for the next restart or expires after 14 days unseen.

## Rules
- Persisted tabs are left out before old and duplicate detection, so one persisted copy plus one unpersisted copy is no longer a duplicate.
- The sweep never closes a persisted tab. It may still put one to sleep, since sleeping keeps the tab open.

## Approaches considered
1. **Our own records, matched after restart (chosen).** Within a session the mark is keyed by tab id in `chrome.storage.session` (exact). `chrome.storage.local` keeps one record per persisted tab (address, position, the window's page list) and re-attaches it after a browser restart or extension update by window match, then address, then nearest position. No extra permission. Verified in `@types/chrome`: `storage.session`, `storage.local`, `alarms`, `tabs.onReplaced`.
2. **Chrome session tab values (rejected).** `sessions.setTabValue` exists only in Firefox; it is absent from `@types/chrome` and Chrome's `sessions` API (which only lists and restores recently closed sessions).
3. **Forget at restart (rejected).** Persisted tabs would come back every restart.

## Non-goals
- Persist all, persisting by page or site, a persisted-tabs page in the options.

## Left to the builder
- Storage key name, message shapes, and how the popup reads marks (likely in the tidy summary).
