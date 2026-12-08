# Persist tabs Implementation Plan

> **For the implementer:** Use `subagent-driven-development` to implement task-by-task.

**Goal:** Let the user persist a single tab (hold Option, click Close-turned-Persist) so it is never listed as old or duplicate and never auto-closed, with a "N persistent" list to release it.
**Architecture:** The mark lives on the tab via `chrome.sessions.setTabValue`, read in `tabsFor` into `TabLite.persisted`. Pure rules in `src/lib/tidy.ts` drop persisted tabs from old/duplicate/close decisions; the popup swaps button labels while Option is held and adds a persistent list.
**Tech Stack:** TypeScript, Chrome MV3, Vite, Vitest (node, no DOM).
**Spec:** `.ai/implementation-plans/2026-12-08-persist-tabs-design.md` plus canvas mock P4 ("Revised: fixed widths, tooltip only").
**Project context cache:** not built (CLAUDE.md read directly).

---

## Ticket-scoped context

- Tab ids change on browser restart; `chrome.sessions` tab values survive session restore and Cmd+Shift+T. Undo (`reopenTabs`, `src/background/tidy.ts:104`) re-creates tabs with `chrome.tabs.create`, which does not carry session values.
- `summarise()` (`src/lib/tidy.ts:162`) builds categories; `duplicateIds`/`duplicateGroups` (`:99`, `:115`) and `staleIds` (`:141`) feed it and the sweep (`src/background/tidy.ts:135`).
- Popup undo is one stack of `ReopenTab[]` batches (`src/popup/index.ts:416`) with helpers in `src/lib/oldTabs.ts`. Close buttons are built in `makeAction` (`src/popup/oldPopover.ts:168`) and `copyRows` (`src/popup/dupPopover.ts:106`).

## Global Constraints

- Hold Option (Alt off macOS) swaps every Close label to Persist in all four places (old list, old popover, duplicate popover, duplicates list); releasing Option or window blur swaps back.
- No visible hint. Each Close gets `title="Hold Option to persist"` and the same text as an accessible description.
- A button's width never changes when its label swaps (reserve the longer label's width).
- Copy: button "Persist" / "Persist tab N"; persisted row note "Persisted. It won't be listed again"; legend "N persistent"; list header "Never listed as old or duplicate"; row button "Release".
- The mark is per tab; closing the tab ends it.
- Persisted tabs are excluded before old and duplicate detection. The sweep never closes a persisted tab; it may still sleep one.
- Every function gets a one-line docblock; every new test is shown to fail with the guarded line broken.

## Review Focus

- One persisted copy + one ordinary copy of a page → neither is a duplicate (Task 1 test).
- Undo of a close of a persisted tab → the reopened tab is still persisted (Task 1, `reopenTabs` carries `persisted`).
- Cmd+Z after a persist → the tab is released and the row returns to Close (Task 2).
- Holding Option then switching window (keyup never arrives) → labels revert on `blur` (Task 2).
- Option+Enter on a focused Close → persists, does not close (Task 2).

---

## Task 1: Persist marks in the rules and background

**Files:**
- Modify: `src/lib/tidy.ts` (`TabLite.persisted?: boolean`; summary entries gain `persisted?`; summary gains `persistent: number` count; exclusion in `staleIds`, `duplicateIds`, `duplicateGroups`, list threshold in `summarise`)
- Modify: `tests/lib/tidy.test.ts`
- Modify: `src/lib/messages.ts` (`ReopenTab.persisted?`; `PersistTabRequest {type:'persistTab'; tabId; on: boolean}` → `{ok:true}|{ok:false;error}`)
- Modify: `src/background/tidy.ts` (`tabsFor` reads the mark, `closeTabsIn` returns it, `reopenTabs` re-applies it, new `persistTab(tabId, on)`)
- Modify: `src/background/handlers/tidy.ts` (route `persistTab`)
- Modify: `src/manifest.ts` (add `'sessions'` permission)

**Interfaces:**
- Produces: `PERSIST_KEY = 'persisted'` session value holding the epoch ms it was persisted; `TabLite.persisted?: boolean` and `persistedAt?: number`; summary entry `persisted?: boolean, persistedAt?: number`; `counts.persistent`. Message `persistTab {tabId, on}`.

**Decisions:**
- Store the persisted time as the value (not `true`) *because* the persistent list shows "Persisted 8 Dec".
- Persisted tabs keep their real category (active/asleep) for the gauge, plus `persisted: true`; they are never `'close'` or `'duplicate'`.
- `on: false` calls `chrome.sessions.removeTabValue`.

**Implement:** Add the pure exclusions with tests, then thread the mark through background reads, closes, Undo and the new message.

**Verify:** `npm test` with new cases: persisted tab never `'close'` via list or auto-close thresholds; `staleIds(...).close` omits persisted, `.sleep` may include it; persisted + ordinary copy → no duplicate group; three copies with one persisted → the other two still a group. `npm run typecheck`.

---

## Task 2: Option swap, persist in place, persistent list; release 0.13.0

**Files:**
- Create: `src/popup/persist.ts` (Option-held state: keydown/keyup Alt, `blur` reset, a body class `opt-held`)
- Modify: `src/popup/oldPopover.ts`, `src/popup/dupPopover.ts` (Close buttons carry both labels stacked for fixed width, `title`, Option-click / Option+Enter → persist; in-place persisted row state with Undo)
- Modify: `src/popup/index.ts` (persist via message; undo stack entries tagged so Cmd+Z can release a persist; legend "N persistent" button opening the persistent list with Release; tick base line for persisted)
- Modify: `src/lib/oldTabs.ts` + `tests/lib/oldTabs.test.ts` (undo stack holds `{kind:'close', tabs} | {kind:'persist', tabId}` or equivalent; pure helpers tested)
- Modify: `src/popup/styles.css`, `README.md`, `package.json`, `package-lock.json`, `src/manifest.ts` (version), `releases/` zip per CLAUDE.md

**Decisions:**
- Fixed width: render both labels in one grid cell (`grid-area: 1/1`), hide the inactive one with `visibility: hidden` *because* the cell then always sizes to the longer label.
- Swap via a class on the popup root toggled on Alt keydown/keyup and reset on `blur` and `visibilitychange`, *because* keyup is lost when focus leaves.
- Persist button colour: teal outline (`--accent-text`), teal fill on hover, pin icon optional; never amber or red.
- Persisted tick: keep its colour, add a 3px dark inset base line (`--fg`).
- Persistent list reuses the `.dup-pop` list shell and favicon rows (`withIcon`), rows show "Tab N · host" and "Persisted <day>"; Release sends `persistTab on:false` and updates in place.

**Don't:**
- Don't add a visible hint line or chip (user rejected).
- Don't let Close all / "Close N old" persist anything.

**Implement:** Build the Option state module and the stacked-label buttons, wire persist/undo/release, add the legend entry and list, then cut release 0.13.0 and sync `releases/tabtastic/`.

**Verify:** `npm test` (undo-stack helpers for persist entries), `npm run typecheck`, `npm run build`; zip manifest shows `0.13.0` and `sessions`. Manual in Chrome: hold Option over both dialogs (no width shift), Option-click persists, Cmd+Z releases, persistent list Release, restart Chrome and the tab is still persisted.

---

## Caveats & known risks

- DOM behaviour has no automated tests; the manual check in Task 2 is the evidence.
- The `sessions` permission may add an install-warning line.
- Native `title` tooltips don't appear on keyboard focus; the accessible description covers screen readers.
