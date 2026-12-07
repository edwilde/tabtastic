# Old tabs dialog Implementation Plan

> **For the implementer:** Use `subagent-driven-development` to implement task-by-task.

**Goal:** Give tabs due to close the duplicate treatment in the popup: a popover from each tick, a list from the legend, per-tab Close with in-place Undo, and Cmd/Ctrl+Z.
**Architecture:** Pure logic in `src/lib/` (opened-time records, row text, undo stack), Chrome wiring in `src/background/`, DOM in a new `src/popup/oldPopover.ts` beside `src/popup/dupPopover.ts`. Matches the project's pure/wiring split.
**Tech Stack:** TypeScript, Chrome MV3, Vite, Vitest (node environment, no DOM).
**Spec:** GitHub issue edwilde/tabtastic#5 plus the approved mock A ("Pinned to the tick"), whose behaviour is written out in Task 2's decisions.
**Project context cache:** not built this run (budgeted session); `CLAUDE.md` is short and was read directly.

---

## Ticket-scoped context

- "Due to close" is `TidyCategory` `'close'` from `summarise()` (`src/lib/tidy.ts:152`). It is empty when stale closing is off or the window is out of scope, and a stale duplicate is categorised `'duplicate'`.
- The popup re-renders the whole gauge after every close (`fillTidy`, `src/popup/index.ts:415`), which drops any open popover. In-place Undo needs the old-tabs list to update its own DOM and only call `fillTidy` when it closes.
- Undo re-creates tabs with `chrome.tabs.create` (`src/background/tidy.ts:98`), so `tabs.onCreated` fires again for every reopened tab, and the tab gets a new id.
- `chrome.tabs.Tab` has no creation time. The extension must record it.
- Gauge ticks are only rendered up to `GAUGE_TICK_LIMIT = 60` (`src/popup/index.ts:395`).
- Popup tokens and the duplicate popover styles live in `src/popup/styles.css:640-860`; `.dup-*` classes are reused where they fit.

## Decisions resolving the issue's open questions

- Unknown opened time shows "not known".
- Above 60 tabs: no tick popover and no tick highlight; the legend list still works.
- Undo history lives in the popup and ends when it closes.

---

## Global Constraints

- Tab ids, positions and titles come from the window summary; nothing new is persisted beyond opened times.
- The Cmd/Ctrl+Z hint shows on the Undo button on hover and focus only. No always-visible shortcut line.
- Amber (`.g-close` swatch) is never a text colour; hover on Close fills with `--danger`, as `button.dup-close` does.
- Every function gets a one-line docblock (user rule). No history in code comments.
- Every new test must be seen to fail with the guarded line broken (user rule); report mutations run and caught.
- `prefers-reduced-motion` disables any transition added.

---

## Review Focus

- A tab reopened through Undo keeps its original opened time, not "now" (Task 1).
- `onCreated` firing after `reopenTabs` has stored the carried time must not overwrite it (Task 1).
- Cmd/Ctrl+Z after a mouse click on Close works: focus stays on the same button, which became Undo (Task 2).
- Closing every row then pressing Cmd/Ctrl+Z repeatedly reopens them newest first, one per press (Task 2, `undoStack` test).
- A row whose tab was closed by the hourly sweep while the popup was open fails gracefully: `closeTabs` returns no closed tabs, the row is marked gone without a stack entry (Task 2).

---

## Task 1: Record when each tab was opened and carry it through the summary and Undo

**Files:**
- Create: `src/lib/opened.ts`
- Create: `tests/lib/opened.test.ts`
- Modify: `src/lib/tidy.ts:6-28,152-173` (TabLite gains `openedAt?`, summary entries gain `openedAt?` and `url`)
- Modify: `tests/lib/tidy.test.ts`
- Modify: `src/lib/messages.ts:99-105` (`ReopenTab` gains `openedAt?: number`)
- Modify: `src/background/tidy.ts` (`tabsFor`, `closeTabsIn`, `reopenTabs`)
- Modify: `src/background/listeners/tabs.ts` (record on `onCreated`, forget on `onRemoved`)

**Interfaces:**
- Produces: `openedKey(tabId: number): string` (`'opened:<id>'`), `openedFrom(store: Record<string, unknown>, ids: number[]): Record<number, number>`
- Produces: summary entry `{ id, category, title, url, lastAccessed?, openedAt? }`; `ReopenTab.openedAt?`

**Decisions:**
- Store one key per tab, `opened:<id>`, in `chrome.storage.session` *because* listener and Undo write concurrently; per-tab keys avoid read-modify-write races on one object, and session storage is wiped with the ids it describes on restart.
- `onCreated` writes only if the key is absent; `reopenTabs` writes the carried time unconditionally after create *because* `onCreated` may run before or after `reopenTabs`, and the carried time must win either way.
- Skip recording for tabs created in the 30 s after `chrome.runtime.onStartup` (a session flag `openedQuietUntil`) *because* session restore re-creates every tab, and stamping them with the restart time would be wrong; they show "not known" instead.
- `onRemoved` deletes the key *because* ids are never reused within a session but storage would otherwise grow all session.

**Don't:**
- Don't put opened times in `chrome.storage.local`: ids are meaningless after a restart.

**Implement:** Add the pure helpers and tests, thread `openedAt` and `url` through `TabLite`, `summarise`, `closeTabsIn` and `reopenTabs`, and add the two listeners.

**Verify:** `npm test` with new cases in `tests/lib/opened.test.ts` (key format, `openedFrom` drops non-numbers and missing ids) and `tests/lib/tidy.test.ts` (`summarise` passes `openedAt` and `url` through). `npm run typecheck` clean.

---

## Task 2: Old-tabs popover, list, in-place Undo and Cmd/Ctrl+Z in the popup

**Files:**
- Create: `src/lib/oldTabs.ts` (pure: `dayLabel(ts, now)`, `daysAgo(ts, now)`, `hostOf(url)`, `undoStack` push/pop/remove)
- Create: `tests/lib/oldTabs.test.ts`
- Create: `src/popup/oldPopover.ts`
- Modify: `src/popup/dupPopover.ts` (export `make`, `signalFor`, `fitBody`, `engaged`, `shutOthers` for reuse; no behaviour change)
- Modify: `src/popup/index.ts:393-519` (due ticks become buttons, legend "N due to close" becomes a button, wire `attachOldPopover`/`attachOldList`, popup-wide undo stack and keydown)
- Modify: `src/popup/styles.css` (append `.old-*` rules after the duplicate block)

**Interfaces:**
- Consumes: summary entries from Task 1 (`url`, `openedAt?`, `lastAccessed?`); messages `closeTabs` / `reopenTabs`.
- Produces: `attachOldPopover(o)`, `attachOldList(o)` with options `{ block, gauge, rows, now, onClose(id): Promise<ReopenTab[]>, onUndo(id): Promise<void>, button? }`.

**Decisions (from mock A):**
- Tick hover opens a single-tab popover joined by a short stem in the amber swatch; click pins it. Content: title (2-line clamp), `Tab N · host`, a two-row grid "Last used: 4 Nov, 34 days ago" / "Opened: 2 Nov" (or "not known"), and `Close tab N`.
- Legend "N due to close" is a button (amber underline, like the duplicates entry) that opens a list in tab order under it: header "Unused for N days or more" (N = `staleCloseDays`) with a "Close all N" danger button; each row shows title (one line, ellipsis), `Tab N · host`, `Used 4 Nov (34 days) · opened 2 Nov`, and a Close button.
- While the list is open, other ticks dim to .22 and due ticks stay full; hovering or focusing a row outlines its tick (existing `.focusing` / `.hl`).
- Close calls `closeTabs` for that one id and updates the row in place: title struck through and muted, third line "Closed. Undo puts it back as tab N", the same button element switches to Undo (class, label, handler) so focus stays. The tick becomes a dashed empty slot.
- Undo button shows `<kbd>⌘Z</kbd>` (Ctrl+Z off macOS) only on `:hover`/`:focus-visible`.
- One popup-wide undo stack of `ReopenTab[]` batches. Old-tab closes, Close all, duplicate closes and "Close N due to close" all push. Cmd/Ctrl+Z (keydown on `document`, ignored in text inputs) pops and calls `reopenTabs`. Undoing one row removes its entry from whichever batch holds it.
- When the list or popover closes after changes, call `fillTidy` once to re-sync counts.

**Don't:**
- Don't call `fillTidy` after each close while the list is open: it destroys the list and loses focus.
- Don't attach the tick popover when the gauge is proportional (>60 tabs).

**Implement:** Build the pure helpers with tests, then the popover module reusing the duplicate popover's layer/arrow/stem patterns, and wire it into `fillTidy`.

**Verify:** `npm test` (`tests/lib/oldTabs.test.ts`: `dayLabel` → `'4 Nov'`, `daysAgo` rounding, `hostOf` strips `www.` and returns `''` for bad URLs, undo stack push/pop/remove order). `npm run typecheck` and `npm run build` clean. Manual in Chrome after Task 3's sync: hover a due tick, open the list, Close then Cmd+Z, Close all then Cmd+Z twice, Esc closes.

---

## Task 3: Release 0.11.0

**Files:**
- Modify: `package.json`, `package-lock.json` (two version lines), `src/manifest.ts`
- Replace: `releases/tabtastic-0.10.5.zip` → `releases/tabtastic-0.11.0.zip`
- Modify: `README.md` (Tidy bullets mention the due-to-close list and Cmd/Ctrl+Z)

**Implement:** Follow `CLAUDE.md` "Cutting a release", then `rsync -a --delete dist/ releases/tabtastic/`.

**Verify:** `npm test && npm run typecheck && npm run build` pass; the zip lists `manifest.json` with `"version": "0.11.0"`.

---

## Caveats & known risks

- DOM behaviour has no automated tests (the suite runs in node); Task 2's manual check is the evidence for it.
- Tabs that existed before this release, and tabs restored after a browser restart, show "Opened: not known".
- A tab the user opens in the 30 s after browser start also shows "not known".
