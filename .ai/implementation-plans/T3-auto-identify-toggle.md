# T3 — Options toggle to disable auto-identify (auto-bind) Implementation Plan

> **For the implementer:** Use `subagent-driven-development` to implement task-by-task.

**Goal:** Give users an options-page toggle ("Auto-identify windows on restart") that, when off, stops the auto-bind reconcile pass from running — addressing the performance concern raised in T3 — while leaving manual rebind and all explicit save/restore actions untouched.

**Architecture:** Keep the pure-core / thin-wiring split. New pure module `src/lib/settings.ts` (a settings bag over `BrowserApi.storageGet/storageSet`, exactly like `src/lib/storage.ts`). Wiring: a `settings` singleton in `runtime.ts`, a new `handlers/settings.ts` message handler, and a single early-return gate at the top of `reconcileBindings()`. The options page reads/writes the setting **only via messages** (it never touches `chrome.storage` directly — consistent with how it already does everything through `send()`).

**Tech Stack:** TypeScript, Chrome MV3, vitest.
**Project context cache:** `~/.claude/projects/-Users-edwilde-Scripts-plugins-Chrome/writing-plans-cache.md` (refreshed 2026-06-15)

---

## Ticket-scoped context

- The auto-bind feature is `reconcileBindings()` in `src/background/reconcile.ts`. It is the **single chokepoint**: every trigger funnels through it — `windows.onCreated`, `onInstalled`, `onStartup` (all in `src/background/listeners/tabs.ts`), and `maybeReconcile()` (same file) which the `tabs.onUpdated` "complete" path calls. Gating *inside* `reconcileBindings()` therefore covers all four triggers with one change; **do not** edit the four call sites in `tabs.ts`.
- The expensive work being gated is `chrome.windows.getAll({ populate: true })` + `storage.listProjects()` + the O(windows × projects) `planReconcile` scoring. The setting check must run **before** `getAll`, so a disabled toggle costs only one `chrome.storage.local` read.
- `storage` permission is already in the manifest (`src/manifest.ts:11`) — no manifest change needed. `chrome.storage.local` is the same store `createStorage` uses (key `projects`); settings will use a separate key `settings`.
- Options page talks to the worker exclusively through `send()` → `chrome.runtime.sendMessage` (`src/options/index.ts:10`). It does **not** import `runtime.ts` (different execution context). So reading/writing the setting from options requires new messages + a handler, not a direct storage call.
- Handler registration pattern (see `src/background/handlers/export-import.ts`): each handler file adds its own `chrome.runtime.onMessage.addListener`, filters by `msg.type`, runs an async IIFE, calls `sendResponse`, and `return true` to keep the channel open. New handler must be imported in `src/background/handlers/index.ts`.
- Default must be **on** (`autoIdentify: true`) so existing installs keep today's behaviour; a missing/absent stored value reads as the default.

---

## Task 1: `src/lib/settings.ts` — settings bag (pure over BrowserApi)

**Files:**
- Create: `src/lib/settings.ts`
- Create: `tests/lib/settings.test.ts`

**Decisions:**
- Shape: `export interface SettingsState { autoIdentify: boolean }` and `export const DEFAULT_SETTINGS: SettingsState = { autoIdentify: true }`. A bag (object under one key `settings`) rather than a per-flag key, so future toggles don't each need a new key + message.
- `createSettings(browser: Pick<BrowserApi, 'storageGet' | 'storageSet'>)` returning `{ read(): Promise<SettingsState>; write(patch: Partial<SettingsState>): Promise<void> }`.
- `read()` — `{ ...DEFAULT_SETTINGS, ...(stored ?? {}) }` so a missing key, or a partial object written by an older build, always yields a complete state with defaults filled in.
- `write(patch)` — read-merge-write the whole bag: `storageSet('settings', { ...(await read()), ...patch })`. (Single-writer service worker + tiny payload — the `createStorage` serialization queue is overkill here; do **not** add one.)
- Storage key constant: `const KEY = 'settings'`.

**Don't:**
- Don't use `Math.random`/`Date.now` — pure module, mirror `src/lib/storage.ts` style.
- Don't read/write `chrome.storage.*` directly — go through the injected `browser` so the unit test can fake it.

**Implement:** Mirror `src/lib/storage.ts`: a factory taking the browser shim, with `read`/`write` over key `settings`, applying `DEFAULT_SETTINGS`.

**Verify:** `tests/lib/settings.test.ts` (copy the `fakeBrowser()` helper from `tests/lib/storage.test.ts`): empty store → `{ autoIdentify: true }`; `write({autoIdentify:false})` then `read()` → false; a stored partial `{}` → defaults; write merges without dropping other keys. `npm test` green.

---

## Task 2: `src/lib/messages.ts` — getSettings / setSettings contract

**Files:**
- Modify: `src/lib/messages.ts` (append under a new `// === T3 — settings ===` fence; file is append-only)

**Decisions:**
- Import `SettingsState` type from `./settings`.
- `GetSettingsRequest = { type: 'getSettings' }`; `GetSettingsResponse = { ok: true; settings: SettingsState }`.
- `SetSettingsRequest = { type: 'setSettings'; patch: Partial<SettingsState> }`; `SetSettingsResponse = { ok: true; settings: SettingsState } | { ok: false; error: string }` — returns the **resulting** full state so the options UI can reflect what was actually stored.

**Implement:** Add the four types inside the new fence; keep the existing append-only fence style.

**Verify:** `npm run typecheck` clean (types only — no runtime behaviour).

---

## Task 3: `src/background/runtime.ts` — settings singleton

**Files:**
- Modify: `src/background/runtime.ts`

**Decisions:**
- `import { createSettings } from '../lib/settings';` and `export const settings = createSettings(browser);` alongside the other singletons, so the handler and the reconcile gate share one instance.

**Implement:** Add the import + exported singleton.

**Verify:** `npm run typecheck` clean.

---

## Task 4: `src/background/handlers/settings.ts` — message handler

**Files:**
- Create: `src/background/handlers/settings.ts`
- Modify: `src/background/handlers/index.ts` (add `import './settings';`)

**Decisions:**
- Follow `handlers/export-import.ts` exactly: one `chrome.runtime.onMessage.addListener`, filter `msg.type !== 'getSettings' && msg.type !== 'setSettings'` → `return undefined`; async IIFE; `return true`.
- `getSettings` → `sendResponse({ ok: true, settings: await settings.read() })`.
- `setSettings` → `await settings.write(msg.patch); sendResponse({ ok: true, settings: await settings.read() })`, wrapped in try/catch returning `{ ok: false, error }`.

**Don't:**
- Don't validate/whitelist patch keys beyond what TypeScript enforces — `Partial<SettingsState>` is the contract; over-engineering not wanted.

**Implement:** New handler mirroring the export-import shape; register it in the barrel.

**Verify:** `npm run typecheck` clean; `npm run build` succeeds (handler is wired into the worker bundle).

---

## Task 5: `src/background/reconcile.ts` — gate the auto-bind pass

**Files:**
- Modify: `src/background/reconcile.ts`

**Decisions:**
- Add `settings` to the `runtime` import. As the **first** statement in `reconcileBindings()` (before `ensureHydrated()` and before `getAll`): `if (!(await settings.read()).autoIdentify) return;`.
- Placing it before `getAll` is load-bearing — that's the whole point of the ticket (skip the populate + scoring when disabled).
- Update the file's top comment to note the pass is skipped when the auto-identify setting is off.

**Don't:**
- Don't gate inside `tabs.ts` (`maybeReconcile`, the listeners) — that would duplicate the setting read across four sites. One chokepoint only.
- Don't gate `handlers/project.ts` `suggestRebind` or `rebindWindow` — manual rebind must keep working with the toggle off (AC).

**Implement:** Early-return at the top of `reconcileBindings()` reading the setting.

**Verify:** `npm test` (existing reconcile/integration tests stay green); manual: with setting off, `reconcileBindings` returns before any `getAll` call (confirmed live in Task 7).

---

## Task 6: `src/options/` — the toggle UI

**Files:**
- Modify: `src/options/index.html` (add a settings section)
- Modify: `src/options/index.ts` (load + persist via `send()`)
- Modify: `src/options/styles.css` (style the toggle row — minimal, match existing look)

**Decisions:**
- Add a labelled checkbox, e.g. a `<section class="settings">` after the `<main id="list">` (or in the header `actions` block — pick whichever reads cleanest with existing styles): `<label><input type="checkbox" id="autoIdentify" /> Auto-identify windows on restart</label>` plus a one-line helper caption explaining it re-links restored windows to their project by matching tab URLs.
- On load: `send<GetSettingsResponse>({ type: 'getSettings' })` and set `checkbox.checked = r.settings.autoIdentify`. Wire this from the existing module-bottom init (next to `void render();`).
- On `change`: `send<SetSettingsResponse>({ type: 'setSettings', patch: { autoIdentify: checkbox.checked } })`. No full re-render needed.
- Reuse the existing `send()` helper and `el()`/DOM style already in the file. Keep it framework-free.

**Don't:**
- Don't make the toggle gate the project list/import/export — only the auto-identify behaviour.
- Don't read `chrome.storage` directly from options — use the messages (matches existing architecture; options runs in a separate context).

**Implement:** Add the checkbox + caption markup, an init that fetches the setting and reflects it, and a change handler that persists it.

**Verify:** `npm run build` succeeds. Live (Task 7): toggle reflects stored state on reopen, and flipping it persists across an options-page reload.

---

## Task 7: Manual verification + docs (human-gated)

**Files:**
- Modify: `CLAUDE.md` (one line under Architecture: the auto-identify pass is user-toggleable via options; default on; stored in `chrome.storage.local` key `settings`).

**Decisions:**
- This task is the live-Chrome proof the unit tests can't give (same gap as T1's pending AC1).
- Build + sync to the loaded extension per CLAUDE.md before testing: `npm run build` then `rsync -a --delete dist/ releases/tabtastic/`, then reload the card in `chrome://extensions`.

**Verify (manual, in real Chrome):**
1. Options shows the toggle; default **on** for an existing install.
2. Turn it **off** → reload the options page → it stays off (persisted).
3. With it **off**: bind a window, quit + reopen Chrome → the restored window does **not** auto-bind (icon stays grey); inspect the service-worker console / add a temporary log to confirm `reconcileBindings` returns before `getAll`.
4. With it **on** (default): same restart auto-binds as today (icon turns teal) — behaviour unchanged.
5. With it **off**: the popup's one-click manual rebind still works.

---

## Caveats & known risks

- A single MV3 service worker cannot directly slow *other* extensions; the real cost is the repeated `getAll({populate:true})` + scoring during the restart storm (many `windows.onCreated` firings). The toggle removes that cost when off — but the implementer should sanity-check the before/after rather than assume the win. The honest framing already lives in the T3 ticket.
- The setting read adds one `chrome.storage.local.get` per reconcile *trigger* when the toggle is **on**. That's negligible next to `getAll({populate:true})`, but note it: we trade a cheap read for the gate.
- Release is **not** in scope here. If a release is wanted afterwards, follow the CLAUDE.md release recipe (bump `package.json`, `package-lock.json` ×2, `src/manifest.ts`; rebuild; replace the committed zip; sync) — likely `0.9.0`. No new permission required (`storage` already granted).

---

## Review record

**Reviewed:** 2026-06-19
**Reviewer:** Claude (Opus subagent, fresh context)
**Branch:** feat/T3-auto-identify-toggle
**Commit:** 4e6e3be (branch point d49dca0; commits dd5f6d5, 6a1f132, 4e6e3be)

### Verification Results
- **Tests:** 89 passed, 0 failed (12 files; `tests/lib/settings.test.ts` adds 4).
- **Typecheck:** clean (`tsc --noEmit`, exit 0).
- **Build:** succeeds (`npm run build`); the settings handler is bundled into the worker.
- **Lint:** no separate lint script exists in `package.json` — nothing to run (not a gap).

### Triage Summary
| # | Finding | Type | Decision |
|---|---------|------|----------|
| — | Tasks 1–6 + Task 7 docs half | Completed as planned | — |
| 1 | `index.ts:347` cast uses `!` where sibling `as HTMLInputElement` casts (309, 337) don't | Deviation (cosmetic) | Skipped |

### Technical Context & Learnings
- **Single chokepoint gate.** `reconcileBindings()` (`src/background/reconcile.ts`) is the one funnel for all four auto-bind triggers (`windows.onCreated`, `onInstalled`, `onStartup`, and `maybeReconcile` via `tabs.onUpdated`). Gating there — `if (!(await settings.read()).autoIdentify) return;` as the **first** statement, before `chrome.windows.getAll({populate:true})` — disables auto-bind for every trigger at one site and costs only a single `chrome.storage.local` read when off. Do not gate the listeners individually.
- **Settings bag pattern.** `src/lib/settings.ts` mirrors `storage.ts`: a factory over an injected `BrowserApi` shim (fakeable in tests), backed by `chrome.storage.local` key `settings` (separate from `projects`). `read()` does `{...DEFAULT_SETTINGS, ...stored}` so missing/partial state from older builds is forward-safe. No serialization queue (single-writer SW) and no patch-key whitelist — both deliberately omitted per plan.
- **Options ↔ worker is message-only.** The options page runs in a separate context and never touches `chrome.storage` directly; it round-trips through `getSettings`/`setSettings` like every other action. Setting `.checked` programmatically does not fire `change`, so the init reflect doesn't trigger a spurious write.
- **Single-key test limitation.** The "write merges without dropping other keys" test cannot prove cross-key preservation while `SettingsState` has one key; the implementation (`{...await read(), ...patch}`) is correct. Add a real preservation assertion when a 2nd setting lands.

### Items Requiring Rework
None.

### Deferred/Skipped Items
- **Finding 1 (skipped):** `src/options/index.ts:347` cast carries a `!` the sibling `as HTMLInputElement` casts at `:309`/`:337` lack. The file is already mixed on this; functionally inert. Left as-is.
- **Task 7 live-Chrome manual proof (human-owned):** persistence across options reload; toggle-off suppresses auto-bind on restart (icon stays grey, `reconcileBindings` returns before `getAll`); toggle-on unchanged; manual rebind still works with toggle off. Cannot run headlessly. Build is already synced to `releases/tabtastic/`.
- **Release 0.9.0:** out of scope per plan; no new permission needed (`storage` already granted).
