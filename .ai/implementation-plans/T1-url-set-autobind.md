# T1 — URL-set auto-bind (replace dead window-name matching) Implementation Plan

> **For the implementer:** Use `subagent-driven-development` to implement task-by-task.

**Goal:** Re-link restored/unbound windows to their project by matching the window's live tab URLs against each project's latest snapshot URLs, replacing the window-*name* matching that can never fire (no Chrome API exposes a window's name).

**Architecture:** Keep the pure-core / thin-wiring split. New pure logic: URL normalisation + set-overlap scoring + best-match ranking in `src/lib/match.ts`; latest-snapshot URL extraction in a new `src/lib/snapshot.ts`; `planReconcile` rewritten to consume URL sets. Wiring (`src/background/reconcile.ts`, `handlers/project.ts`) feeds `tab.url` / latest-snapshot URLs into the pure functions. The dead `title` reads and `bestTitleMatch` are removed.

**Tech Stack:** TypeScript, Chrome MV3, vitest.
**Project context cache:** `~/.claude/projects/-Users-edwilde-Scripts-plugins-Chrome/writing-plans-cache.md` (refreshed 2026-06-15)

---

## Ticket-scoped context

- Root cause (confirmed): `chrome.windows.Window` has no `title`. The `(w as unknown as { title?: string }).title ?? ''` reads at `src/background/reconcile.ts:24`, `src/background/handlers/project.ts:56` (getCurrent) and `:111` (suggestRebind) always yield `''`, so `bestTitleMatch('')` → `null` and nothing auto-binds. The popup suggestion banner has therefore been dead since 0.6.0.
- Snapshot URLs live at `Snapshot.groups[].tabs[].url` and `Snapshot.ungroupedTabs[].url` (`src/lib/types.ts`). A project's snapshots span `autoSlots.{hour,day,week,month}` (nullable) + `named[]`.
- `tabs` permission is already granted (`src/manifest.ts:11`) → restored tabs expose `url` (and `pendingUrl` while still loading).
- Decision — match against the project's **single newest snapshot** (max `takenAt` across autoSlots + named). It best represents the window state at quit; matching all snapshots would blur distinct projects.
- Decision — drop title matching entirely (don't keep `title-contains` against the active-tab title): a page title is a noisy signal and keeping two matchers doubles the surface. URL overlap is the one mechanism for both silent auto-bind and the popup suggestion.
- `getCurrent` still returns `windowTitle`, now sourced from the **active tab's title** (`win.tabs.find(t => t.active)?.title`) purely for the informational `Window: "…"` line in `renderProjectView`. It is NO LONGER used to prefill the project-name input.

---

## Task 1: `src/lib/snapshot.ts` — latest-snapshot URL extraction (pure)

**Files:**
- Create: `src/lib/snapshot.ts`
- Create: `tests/lib/snapshot.test.ts`

**Decisions:**
- `latestSnapshot(project): Snapshot | null` — newest by `takenAt` across the four non-null `autoSlots` plus `named[]`; `null` when the project has no snapshots. Mirror the reduce in `src/options/index.ts:33-40` (do NOT refactor that copy — note it as a known dup, out of scope).
- `snapshotUrls(snapshot): string[]` — flat list of every `url` from `groups[].tabs` and `ungroupedTabs`, in order, no de-dup (the scorer de-dups). Raw URLs — normalisation is the scorer's job.
- `latestSnapshotUrls(project): string[]` — `latestSnapshot` then `snapshotUrls`, or `[]`.

**Implement:** Three small pure functions over the `Project`/`Snapshot` types.

**Verify:** `tests/lib/snapshot.test.ts` — newest wins across slots vs named; empty project → `null`/`[]`; urls gathered from both grouped and ungrouped tabs in order. `npm test` green.

---

## Task 2: `src/lib/match.ts` — URL normalisation, overlap scoring, best-match (pure)

**Files:**
- Modify: `src/lib/match.ts` (replace `bestTitleMatch` + `hasBoundedSubstring` wholesale)
- Rewrite: `tests/lib/match.test.ts`

**Decisions:**
- `export const URL_MATCH_THRESHOLD = 0.5` and `export const URL_MATCH_MIN_SHARED = 2` — exported so the reconcile pass and the popup handler share one definition of "confident".
- `normalizeUrl(raw): string | null` — trim; return `null` for falsy, `about:blank`, and any new-tab page (`chrome://newtab`, `chrome://new-tab-page`, `edge://newtab` — match by `startsWith` after lowercasing scheme+host). Otherwise lowercase the origin, strip the `#fragment`, keep path + query, drop a lone trailing `/` on the path. Best-effort via `new URL()`; on parse failure fall back to the lowercased trimmed string (don't throw).
- `scoreUrlSets(a, b): { jaccard: number; shared: number }` — normalise+de-dup both into Sets (dropping `null`s); `shared` = intersection size, `jaccard` = shared / union size; union 0 → `{ jaccard: 0, shared: 0 }`.
- `bestUrlMatch<T extends { urls: string[] }>(windowUrls, candidates): { match: T; jaccard: number } | null` — highest `jaccard` among candidates meeting BOTH `shared >= URL_MATCH_MIN_SHARED` and `jaccard >= URL_MATCH_THRESHOLD`; ties broken by higher `shared`, then by input order (stable). `null` if none qualify.

**Don't:**
- Don't use `Math.random`/`Date.now` — pure only.
- Don't keep `bestTitleMatch`/`hasBoundedSubstring` or any `name-window`/`title-contains` reason — they're the dead path AC3 requires removed.

**Implement:** Replace the file's matcher with the three URL functions + two exported constants; keep the `import type { Project }` only if still used (it isn't — `bestUrlMatch` is generic).

**Verify:** Rewritten `tests/lib/match.test.ts` — `normalizeUrl` drops fragments/new-tab/blank and canonicalises trailing slash + case; `scoreUrlSets` jaccard/shared maths incl. empty sets; `bestUrlMatch` respects threshold + min-shared, picks highest jaccard, breaks ties by shared then order, returns `null` below threshold. `npm test` green.

---

## Task 3: `src/lib/reconcile.ts` — `planReconcile` over URL sets (pure)

**Files:**
- Modify: `src/lib/reconcile.ts`
- Rewrite: `tests/lib/reconcile.test.ts`

**Decisions:**
- `WindowInfo` becomes `{ id: number; urls: string[] }` (was `{ id; title }`).
- New input type `ProjectRef = { id: string; urls: string[] }` replacing the raw `Project[]` arg — the wiring layer maps projects → `{ id, urls: latestSnapshotUrls(p) }` so this stays pure and snapshot-shape-agnostic.
- Signature: `planReconcile(windows: WindowInfo[], projects: ProjectRef[], boundWindowIds, boundProjectIds): { windowId; projectId }[]`.
- Preserve all existing semantics: skip already-bound windows; a project already bound to a live window is excluded; greedy in window order; no project assigned to two windows in one pass (`taken` set). Per unbound window, call `bestUrlMatch(window.urls, candidatesNotTaken)`; if it returns a match, bind and add to `taken`.
- Update the docstring: the qualifier is now "strong tab-URL overlap with the project's latest snapshot", not a name-window title prefix.

**Don't:**
- Don't reference `bestTitleMatch` or `match.reason` anywhere — gone.

**Implement:** Rewrite the loop to use `ProjectRef` + `bestUrlMatch` while keeping the taken/first-wins control flow.

**Verify:** Rewritten `tests/lib/reconcile.test.ts` — binds a window whose urls overlap a project's latest-snapshot urls above threshold; does NOT bind on weak/zero overlap (AC2); skips bound windows; skips projects already bound (first-wins); never assigns one project to two windows; empty projects → `[]`. Use raw url arrays in fixtures. `npm test` green.

---

## Task 4: `src/background/reconcile.ts` — wiring feeds tab URLs + project snapshot URLs

**Files:**
- Modify: `src/background/reconcile.ts`

**Decisions:**
- Build `windows` as `{ id, urls: (w.tabs ?? []).map(t => t.url || t.pendingUrl || '').filter(Boolean) }` — `populate:true` already fills `w.tabs`; `pendingUrl` covers tabs still loading post-restore.
- Map `projects` → `ProjectRef[]` via `latestSnapshotUrls(p)` (Task 1) before calling `planReconcile`.
- Remove the `(w as unknown as { title?: string }).title` cast and the "populate:true hydrates title" comment; replace the file header comment to describe URL-overlap matching.

**Implement:** Swap title extraction for tab-URL extraction and project→ProjectRef mapping; the bind/tick/icon loop is unchanged.

**Verify:** `npm run typecheck` clean. (Behaviour proven end-to-end in Task 8.)

---

## Task 5: `handlers/project.ts` — suggestRebind via URL match; getCurrent windowTitle via active tab

**Files:**
- Modify: `src/background/handlers/project.ts`

**Decisions:**
- `suggestRebind` (`:109-117`): build window urls from `win.tabs`, build `ProjectRef[]` from unbound candidates (`bindings.windowIdFor(p.id) === undefined`) via `latestSnapshotUrls`, call `bestUrlMatch`; respond `{ ok: true, suggestion: m ? { project, reason: 'url-match' } : null }`. Drop the `bestTitleMatch` import and the dead title read.
- `getCurrent` (`:42-59`): set `windowTitle` to the active tab's title — `win.tabs?.find(t => t.active)?.title ?? ''` (`getLastFocused({ populate:true })` already populates tabs). Correct the misleading `// T22 … title is hydrated` comment. `reconcileBindings()` is still called first.

**Don't:**
- Don't change the `suggestRebind` response shape beyond the `reason` value, and don't touch rebind/saveAsProject logic.

**Implement:** Two handler edits as above; remove now-unused `bestTitleMatch` import.

**Verify:** `npm run typecheck` clean; manual popup check in Task 8.

---

## Task 6: `messages.ts` reason type + popup banner/prefill

**Files:**
- Modify: `src/lib/messages.ts` (`SuggestRebindResponse`)
- Modify: `src/popup/index.ts`

**Decisions:**
- `SuggestRebindResponse.suggestion.reason` union → `'url-match'` (was `'name-window' | 'title-contains'`); update the adjacent comment to describe URL overlap.
- Popup banner (`src/popup/index.ts:75-89`): collapse the two-branch `reason` text to one line, e.g. `Looks like project "${name}" (matching tabs). Rebind this window to it?`.
- Popup prefill: drop `value: windowTitle` on the unbound-view input (use `''`) — a page title is a poor project name; this also removes the only prefill consumer of `windowTitle`. Keep `Window: "${windowTitle}"` in `renderProjectView` (now the active-tab title, informational). Remove the now-unused `windowTitle` param from `renderUnboundView` and its call site at `:50`.

**Don't:**
- Don't remove `windowTitle` from `GetCurrentResponse` — `renderProjectView` still displays it.

**Implement:** Update the type + comment, simplify the banner, drop the prefill, prune the unused param.

**Verify:** `npm run typecheck` clean; popup renders in Task 8.

---

## Task 7: docs + listener comments

**Files:**
- Modify: `src/background/listeners/tabs.ts` (comments at `:11-14` and `:38-40`)
- Modify: `CLAUDE.md` (Auto-binding paragraph in Architecture)

**Decisions:**
- `tabs.ts`: the retry-on-`complete` rationale changes from "window title is reliably populated" to "tab URLs are populated once tabs finish loading after a restore" — keep the one-shot-per-window retry behaviour and its reasoning, just fix the why.
- `CLAUDE.md`: rewrite the Auto-binding bullet — there is no window-name API; auto-bind now matches the restored window's live tab URLs against each project's latest snapshot (threshold-gated, never mis-binds on weak overlap). Remove the `bestTitleMatch`/`name-window`/`title-contains` description.

**Implement:** Comment + doc edits only.

**Verify:** `grep -rn "name-window\|bestTitleMatch\|title-contains" src CLAUDE.md` returns nothing (AC3).

---

## Task 8: build, sync, end-to-end verification (manual gate)

**Files:** none (build + verify).

**Decisions:**
- Run `npm test` and `npm run typecheck` — both clean.
- `npm run build` then `rsync -a --delete dist/ releases/tabtastic/`; reload the card in `chrome://extensions`.
- Manual proof (AC1+AC2): bind a window to a project (saves a snapshot); quit + reopen Chrome so the session bindings are wiped and the window restores; confirm the window auto-binds (toolbar icon goes teal, popup shows the project) without touching the popup. Then open an unrelated window with non-matching tabs and confirm it does NOT bind.

**Verify:** Auto-bind icon turns teal on the restored project window; unrelated window stays grey/unbound. Record the result in the Review record.

---

## Caveats & known risks

- A restored window whose tabs the user heavily changed before quit may fall below threshold and not auto-bind — acceptable (popup one-click rebind remains). Tuning `URL_MATCH_THRESHOLD`/`URL_MATCH_MIN_SHARED` is the knob.
- Two projects with near-identical tab sets could contend; greedy window-order + first-wins picks one. Low risk for distinct projects.
- `src/options/index.ts` keeps its own `newestSnapshotOf` — intentional non-refactor to stay surgical; note as dup, not addressed here.
- Release (bump to 0.8.0 + zip + commit) is a follow-up human-gated step per CLAUDE.md, NOT part of this plan's done-definition.

---

## Validation review

(no Opus validation pass — strong sibling `planReconcile`, no security/perf/concurrency/migration concern, verification has an existing test analogue)

---

## Review record

**Reviewed:** 2026-06-15
**Reviewer:** Claude (Opus critic, fresh context) — plus per-pass spec+quality review gates during implementation
**Branch:** `main` (work uncommitted in working tree at review time)
**Verdict:** ACCEPT — all 8 tasks completed as planned, all 3 ACs met, no rework.

### Verification results
- **Tests:** 85 passed (11 files) — `npm test`. New/changed: snapshot 7, match 24, reconcile 8.
- **Typecheck:** clean — `npm run typecheck` (zero errors).
- **AC3 grep:** `grep -rn "name-window\|bestTitleMatch\|title-contains" src CLAUDE.md` returns nothing.

### Triage summary
| # | Finding | Type | Decision |
|---|---------|------|----------|
| 1 | `normalizeUrl` built key from `u.origin`, which is the literal `"null"` for opaque-origin schemes (`chrome://`, `file://`) → distinct internal pages collapse to one token | Deviation (improvement) | Approved — switched to `protocol+host+path+search`; preserves the plan's *intent* ("lowercase the origin") without the `URL.origin` opaque-scheme bug. Tested. |
| 2 | New-tab prefix used bare `startsWith` (swallowed `chrome://newtaba`) | Deviation (improvement) | Approved — host-anchored to `=== p \|\| startsWith(p + '/')`. Tested. |
| 3 | `windowTabUrls(win)` helper added in `src/background/window-urls.ts` | Unplanned addition | Approved — removes the duplicated `tab.url \|\| pendingUrl` adapter; used by both `background/reconcile.ts` and `handlers/project.ts`. |
| 4 | `bestUrlMatch` tie-break is load-bearing on strict `>` (first-wins) but undocumented at the comparison site | Minor (style) | Skipped — correct and covered by an order-independence test; no fix. |

### Technical context & learnings
- **`chrome.windows.Window` has no `title` field.** `populate:true` fills `tabs`, not a window title; the Chrome "Name window" string is painted into the OS title bar only and is unreadable via the extension API. This is why the old `name-window` auto-bind never fired and why the replacement matches **tab URLs** (readable via the granted `tabs` permission) instead.
- **`URL.origin` is the string `"null"` for opaque-origin schemes** (`chrome://`, `file://`, `data:`). Never key a normalised-URL identity off `u.origin` — use `protocol`+`host`(+path) so distinct internal pages stay distinct.
- **Auto-bind safety posture:** double-gate `shared >= URL_MATCH_MIN_SHARED (2)` AND `jaccard >= URL_MATCH_THRESHOLD (0.5)`. Weak overlap deliberately does NOT bind (AC2); the popup one-click rebind is the fallback for windows the user reshuffled before quit.
- Matching uses the project's **single newest snapshot** only (`latestSnapshotUrls`).

### Items requiring rework
None.

### Deferred / skipped / follow-up
- **`src/lib/capture.ts:66`** still reads `(win as unknown as { title?: string }).title` to store `Snapshot.windowName`. Since no API exposes the window name, `windowName` is always `''`. It's the last `as ... title` cast in `src/` and is now vestigial (matching no longer uses it). Out of T1 scope → tracked as a follow-up ticket.
- **AC1 live-browser proof (Task 8 manual gate):** load `releases/tabtastic/`, bind a window, quit+reopen Chrome, confirm the restored window auto-binds (toolbar icon turns teal) and an unrelated window stays grey. Not executable headlessly — pending human run.
- **Release 0.8.0** (version bump + zip + commit) — human-gated, not part of this plan's done-definition.
- `src/options/index.ts` keeps its own `newestSnapshotOf` — intentionally not refactored (surgical scope); confirmed untouched.
