# Tidy tabs: design (issues #1, #2, #3)

Directions chosen on the design board (2026-11-27): #1 C "Only when I tidy", #2 A "Two plain settings", #3 C "Window gauge" with C2 separation.

## Decisions

### #1 Duplicates (same window only)
- Duplicate = same `normalizeUrl` (src/lib/match.ts) within one window. Cross-window out of scope.
- Keeper per URL group: pinned, then grouped, then most recently accessed, then lowest index. Pinned, audible and active tabs are never closed.
- Setting `duplicateMode`: `'tidy'` (default: only when Tidy is pressed) or `'sweep'` (also closed by the hourly sweep). Options page shows these as a radio pair. The "as soon as they open" choice from the mockup was dropped: the chosen direction is "nothing closes on its own".

### #2 Stale tabs
- Staleness from `tab.lastAccessed` (Chrome 121+). Tabs without it are ignored.
- Settings: `staleSleepEnabled` (false), `staleSleepDays` (3), `staleCloseEnabled` (false), `staleCloseDays` (14), `staleScope` `'projects' | 'all'` (`'projects'`). Off by default per the user (2026-11-28).
- Close days must exceed sleep days when both are on; the options page shows an inline error and does not save an invalid value.
- Never sleep or close: pinned, audible, active, non-http(s), or title/URL matching draft/compose/checkout/unsaved/`/edit`.
- Hourly `chrome.alarms` sweep `tidy-sweep`: in scope windows, discard sleep candidates (`chrome.tabs.discard`), remove close candidates, and remove duplicates when `duplicateMode === 'sweep'`.

### #3 Popup gauge
- Shown in the popup for the current window (bound and unbound views), below the window meta lines.
- One bar, a tick per tab (proportional blocks above 60 tabs), coloured active / asleep (discarded) / due to close / duplicate. Legend with counts. "Close N tabs" link when N > 0, Undo after.
- Category precedence per tab: duplicate, due to close, asleep, active. "Due to close" only counts when stale close is on and the window is in scope.
- Separation (C2): block padding-bottom 28px, full-bleed 1px hairline, primary button margin-top 28px. No heading or label.
- Tidy closes duplicates + due-to-close in that window. Undo reopens the closed URLs at their indexes (background, not active). Group membership is not restored.

## Out of scope
Cross-window duplicates; restoring tab groups on undo; toolbar badge; notifications.
