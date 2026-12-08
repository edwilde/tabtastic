# T4: Tidy tabs (duplicates, stale sleep/close, popup gauge) implementation plan

Design: `.ai/implementation-plans/2026-11-28-tidy-tabs-design.md`. Issues #1, #2, #3.

Keep the pure-core / thin-wiring split: all decisions in `src/lib/tidy.ts` (unit-tested), Chrome calls in `src/background/`.

## Task 1: settings
- `src/lib/settings.ts`: add `duplicateMode: 'tidy' | 'sweep'` ('tidy'), `staleSleepEnabled` (false), `staleSleepDays` (3), `staleCloseEnabled` (false), `staleCloseDays` (14), `staleScope: 'projects' | 'all'` ('projects').
- Test defaults fill in for an older stored bag.

## Task 2: `src/lib/tidy.ts` (pure)
- `TabLite` = `{ id, index, url, title, pinned, audible, active, discarded, groupId, lastAccessed? }`.
- `duplicateIds(tabs)`: ids to close; keeper pinned > grouped > newest lastAccessed > lowest index; never pinned/audible/active.
- `isProtected(tab)`: pinned, audible, active, non-http(s), draft-like title/URL.
- `staleIds(tabs, now, settings)`: `{ sleep, close }` by days since lastAccessed; sleep skips discarded tabs and tabs in close.
- `summarise(tabs, now, settings, inScope)`: per-tab category (duplicate > close > asleep > active) plus counts and `closeIds`.
- Tests in `tests/lib/tidy.test.ts`, each seen to fail under a mutation.

## Task 3: background wiring
- `src/background/tidy.ts`: `tabsFor(windowId)`, `windowInScope`, `sweep()`, `tidyWindow(windowId)` returning closed `{url,index}` list, `reopen(windowId, tabs)`.
- `src/background/listeners/tidy.ts`: create hourly alarm `tidy-sweep` on install/startup, run `sweep()` on it.
- `src/background/handlers/tidy.ts`: messages `getTidySummary`, `tidyWindow`, `reopenTabs`. Types in `src/lib/messages.ts`.

## Task 4: options page
- "Tidying" settings: sleep row, close row (number inputs inline), scope select, duplicates radio pair. Inline error when close <= sleep; invalid values are not saved.

## Task 5: popup gauge
- `renderTidy(root, windowId)` in both popup views after the meta lines: bar, legend, "Close N tabs" link, Undo. C2 spacing.

## Task 6: release
- Bump to 0.10.0 in package.json, package-lock.json (2 places), src/manifest.ts. Build, replace zip, sync `releases/tabtastic/`. README: document the new features (no screenshots exist).

## Implementation review (2026-11-28)

Built as planned, with these deltas from code review on PR #4:
- Duplicate keys include the `#fragment`, so hash-routed pages of one app are not duplicates.
- Duplicates skip every protected tab (draft-like and non-web too), not only pinned/audible/active.
- The sweep skips out-of-scope windows entirely, duplicates included.
- Options validate only enabled day counts and save the other tidying fields regardless; day inputs save on `change`.
- The "as soon as they open" duplicate mode was not built (design decision).

Not verified: popup and options rendering in a loaded extension, and the hourly sweep firing.

## Addendum (2026-11-30): duplicate popover

Chosen on the design board as option C2 ("sliding pointer"). Clicking or hovering a striped duplicate tick draws a bracket under the gauge joining every copy of that page. A popover below it has one "Close tab N" button per copy, with its last-used age. The popover's pointer slides to the copy whose button is hovered or focused, and that copy's tick dims.

- `src/lib/tidy.ts`: `duplicateGroups` lists every copy of each duplicated page in tab order. `summarise` returns it as `groups`, and each category entry now carries `title` and `lastAccessed`.
- `closeTabs` message and `closeTabsIn` in `src/background/tidy.ts` close chosen tabs in one window. `tidyWindow` reuses it.
- `src/popup/dupPopover.ts` draws the bracket and popover; `fillTidy` attaches it in tick mode only (60 tabs or fewer). Closing goes through the existing "Closed N tabs. Undo" status.
- Not in block mode: above 60 tabs there is no per-tab tick to click.
