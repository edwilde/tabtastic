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
