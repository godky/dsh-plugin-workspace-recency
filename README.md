# dsh-plugin-workspace-recency

**Your most recently active workspace, always first — and the ones you pin, always on top.**
*Moves the workspace of your most recently active session to the top of the DSH workspace list, and lets you pin workspaces from the sidebar.*

**English** | [简体中文](README.zh.md)

[![CI](https://github.com/godky/dsh-plugin-workspace-recency/actions/workflows/ci.yml/badge.svg)](https://github.com/godky/dsh-plugin-workspace-recency/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-plugin-workspace-recency.svg)](https://www.npmjs.com/package/dsh-plugin-workspace-recency)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

When you have a lot of workspaces, the one you are actually using sinks to the bottom of the list. This plugin watches your session activity: send a message in a workspace and it automatically moves that workspace to the top of the sidebar workspace list; on every DSH launch, it also sorts once by the most recent user session activity. You can also pin workspaces so they stay in a fixed top block, ordered by their own most recent qualifying session activity. No configuration required — install and go.

> It only changes the order of the workspace list. Your workspaces, sessions and messages stay untouched.

## What it looks like

| Order | Before | After sending a message in "current-project" |
| --- | --- | --- |
| 1 | Old project A | **current-project** |
| 2 | Old project B | Old project A |
| 3 | **current-project** | Old project B |
| 4 | Old project C | Old project C |

With pinned workspaces, the pinned block always leads and is ordered by each pinned workspace's most recent qualifying session activity (newest first):

| Order | Workspaces | Pinned? |
| --- | --- | --- |
| 1 | Pinned project A | pinned (more recent session activity) |
| 2 | Pinned project B | pinned (older session activity) |
| 3 | **current-project** | unpinned, active |
| 4 | Old project C | unpinned |

Sending a message in a pinned workspace moves that workspace to the front of the pinned block and leaves the unpinned workspaces in their current relative order.

## Features

- **Move to top on message**: send a user message in a session and its workspace moves to the front of the unpinned workspaces; when the workspace is pinned, it moves to the front of the pinned block instead, without reordering the unpinned section.
- **Pin workspaces from the sidebar**: right-click a workspace row (or open its `…` menu) and choose **Pin workspace** / **Unpin workspace**, using the same pin icon and menu styling as session pinning. Pinned workspaces form the leading block, ordered by each workspace's most recent qualifying session activity (newest first). Pins with no activity information follow active pins, and ties or unknown pins keep the stored pin order (most recently pinned first). Pinning places the workspace according to that activity order; unpinning removes it while the remaining pinned block stays activity-sorted at the top, and the released workspace joins the unpinned ordering. Pinned workspaces also show an inline pin marker on their sidebar row; it is a best-effort DOM enhancement that silently hides itself if the DSH sidebar DOM structure changes.
- **Access-aware menu and resilient requests**: when the host access service explicitly reports that the current caller may not reorder a workspace, its **Pin workspace** / **Unpin workspace** item is hidden; a missing service or an unreadable answer leaves it visible. A failed pin/unpin request (excluding aborts and disposal) shows at most one failure notice every 30 seconds and re-reads the pin list once in the background, guarded by the same request sequence and timeout so a late response cannot overwrite a newer update; missing or failing host notifications never break the pin state.
- **Page refreshes and quiet updates**: focusing the window, coming back online or making the tab visible refreshes the pin cache in the background; overlapping events share one in-flight request, and listeners are removed with in-flight requests aborted when the plugin disposes. A response whose pinned members are unchanged (even if only the order changed) publishes no new snapshot and re-notifies no menu or row marker.
- **Tidy up on launch**: on every DSH launch, the pinned block is sorted by the latest qualifying session activity and restored to the top, and the most recently active unpinned workspace is placed first in the unpinned section. If the summary read fails, times out or returns malformed data, the pinned block is still restored to the top in stored pin order.
- **Stable under rapid messages**: reorders run serially in arrival order, so rapid consecutive messages settle on the last active workspace at the front of its section.
- **Order only, no data changes**: workspace titles, session ownership, archive state and the official session pin state are untouched, and sessions inside a workspace keep their order. Pin state is stored by this plugin in its own profile file; recent activity times are kept in memory only.
- **Quiet on failure**: a failed reorder, startup sync or pin-store operation only writes a sanitized log entry; it never blocks DSH or other session operations.
- **Zero dependencies, host + client**: no third-party runtime dependencies, no changes to DSH itself, and the browser bundle ships ready to use (`lib/client.js`, no build step).

## Installation

### Via the DSH CLI (recommended)

```sh
dsh plugin --profile <profile> add dsh-plugin-workspace-recency
```

Replace `<profile>` with your profile name (for example `web` for the Web UI). It installs this package into the profile directory and adds it to `dsh.profile.bundles` automatically; the bundled `cordis.patch.yml` inserts the plugin row directly into a standard DSH profile.

To install the latest code straight from GitHub:

```sh
dsh plugin --profile <profile> add github:godky/dsh-plugin-workspace-recency
```

### Via the DSH UI

1. Start DSH and open **Plugins** in the sidebar (or **Settings → Plugin Management**).
2. Click **Add Plugin** in the page header.
3. Enter the package name `dsh-plugin-workspace-recency` and confirm.

A restart is usually unnecessary: Web and desktop profiles enable HMR by default, so the installation recomposes the profile and hot-loads the plugin immediately; only startup-only profiles without HMR (such as headless / SDK / ACP) need one restart.

### Uninstall

```sh
dsh plugin --profile <profile> remove dsh-plugin-workspace-recency
```

## Usage

The plugin is enabled by default after installation and needs no configuration.

1. Confirm the plugin is enabled under **Settings → Plugins**.
2. **Pin a workspace**: right-click a workspace row in the sidebar (or open its `…` menu) and choose **Pin workspace**. The workspace enters the pinned block at the position implied by its most recent qualifying session activity (or after active pins when it has no activity information) and shows the filled pin icon in the menu; choose **Unpin workspace** to release it.
3. Create or continue a session in an unpinned workspace and send a message; that workspace moves to the top of the unpinned section, right after the pinned block. Sending a message in a pinned workspace moves that workspace to the front of the pinned block.
4. **Manual drags**: while enabled, dragging keeps the pinned block sorted by recent session activity at the top and preserves the relative order you set inside the unpinned section. Dragging rows inside the pinned block is corrected back to the activity sort. To take full manual control including the pinned block, disable the plugin under **Settings → Plugins**; the plugin keeps the current order, stops adjusting automatically, and keeps the saved pin list for when it is enabled again.

## Behavior rules

| Scenario | Behavior |
| --- | --- |
| Pinned block ordering | Ordered by each pinned workspace's latest qualifying session `updatedAt` (a non-negative finite number) descending (newest first); ties and workspaces without activity information keep stored pin order (most recently pinned first), with unknown pins after all active pins |
| Send a user message in an unpinned workspace | The workspace owning that session moves to the front of the unpinned section (after the pinned block); other unpinned workspaces keep their relative order |
| Send a user message in a pinned workspace | The workspace moves to the front of the pinned block; the unpinned section keeps its relative order; no write when it is already first in the pinned block |
| Rapid consecutive messages | Reorders run serially; the last active workspace ends up first in its section (pinned or unpinned) |
| Pin a workspace | Adds it to the ordered pin list and persists it to disk before the order write; its position in the pinned block follows its latest qualifying session activity, or the stored pin order (most recently pinned first) among unknown pins |
| Unpin a workspace | Removes it from the pinned list; the remaining pinned block stays at the top sorted by recent session activity, and the released workspace joins the unpinned ordering (first) without reordering the other unpinned workspaces |
| Pinned workspace marker | Pinned workspace rows show an inline-SVG pin marker next to the title, driven by cached `pinnedWorkspaceIds` without intercepting row clicks, drags, context menus or the new-session button; it updates on pin/unpin and background refreshes, is removed from non-pinned rows, and silently degrades (no marker) if the DSH sidebar DOM structure changes |
| Access denied | The Pin workspace / Unpin workspace item is hidden only when the host access service explicitly returns `false` for workspace reordering; a missing service or an unreadable/malformed answer is treated as allowed |
| Pin/unpin request fails | Non-abort failures show at most one failure notice every 30 seconds and trigger one background pin-list refresh with the existing timeout and sequence guard; the cache is kept until a newer response arrives; success notices are not throttled |
| Return to the page | Window focus, window online and a visible-tab `visibilitychange` refresh the pin cache in the background; overlapping events share one request; listeners are removed and in-flight requests aborted on dispose; missing or throwing window/document APIs degrade silently |
| Unchanged pinned set | A successful GET or POST whose pinned members are unchanged (identical or reordered) publishes no new snapshot and notifies no menu or marker subscribers; the response still advances the request sequence so an older GET cannot overwrite newer state |
| Start DSH | Restores the pinned block sorted by the latest qualifying session activity from session summaries, asynchronously reads those summaries (10s abortable timeout) and moves the most recently active unpinned workspace forward once; a failed, timed-out or malformed summary read still restores the pinned block to the top in stored pin order; only a qualifying visible, non-hidden, unarchived user message that belongs to a workspace cancels the startup sync — hidden, archived and unowned messages are ignored and do not affect it |
| Pinned block sort sources | Startup session summaries and live user messages (kept as per-session activity contributions in memory; live messages use a monotonic sequence and always rank above any startup summary `updatedAt`) determine each workspace's recent activity time; pin, unpin, reconciliation and later messages reuse the same order with the current `archivedSessionIds` filter applied |
| Hidden `subagent` / `side` sessions | Ignored, including for pinned-block ordering |
| Archived sessions | Ignored, including for pinned-block ordering; archiving a session stops its cached summary or live activity from counting on the next reorder (reconcile, pin/unpin or message) |
| Sessions not owned by any workspace | Ignored, including for pinned-block ordering |
| Workspace already first in its section | No write |
| `blank` sessions (startup sync only) | Not counted, including for pinned-block ordering |
| `rewind` sessions (startup sync only) | Counted like ordinary sessions |
| New / created workspace | The host prepends new workspaces; the plugin immediately restores the pinned block to the top in recent-session order and places the new workspace first in the unpinned section (after the pinned block) |
| Manual drag | The host's order change immediately restores the pinned block to the top in recent-session order; the dragged relative order inside the unpinned section is preserved |
| Workspace deleted | The host order change is reconciled immediately so the remaining pinned block stays on top in recent-session order; stale pin ids are ignored and pruned on the next pin write |
| Concurrent workspace changes | Every move re-reads the workspace list and re-plans the next single move (at most `max(workspace count, 2)` writes per pass), so changes between writes are picked up and a vanished target or anchor is skipped silently |
| Disable / uninstall | Removes the event listeners (`session/event`, `domain/changed`, `session/created`) and client menu contribution, aborts startup sync and discards queued tasks; keeps the current workspace order, pin file and does not roll back to an older order |

## Compatibility

- DSH `>= 0.3.0-rc.2` (declared in `package.json` under `engines.dsh`)
- Host + Web client plugin: the browser half is the prebuilt lazy-CJS bundle `lib/client.js`; no build step is required after install
- Zero third-party runtime dependencies
- Requires the `workspaceRegistry` and `sessionController` services and the `session/event` listener from the DSH host
- Listens to the host's `domain/changed` event for workspace order changes; `session/created` is an additional fallback that only covers the session-creation path (for example a new workspace plus its blank session). On hosts without `domain/changed`, manual drags, workspace deletions and other order changes are corrected only by a later reorder or startup sync; event-triggered reconcile tasks yield one macrotask before reading so the registry state is published (startup sync and direct user-message tasks are not delayed). Reconciliation uses the maintained in-memory activity contributions (filtered against the current archived session set), so it keeps the pinned block in recent-session order rather than reverting to the raw pin file order.
- Optional host services: `profileContext` (where pins are stored) and `connection` (pin HTTP route for the sidebar menu); without them the core auto-ordering still works
- Optional client access service: `ctx.get?.('remoteAccess')` is consulted in the menu resolver when present; it only hides the item when the host explicitly answers that workspace reordering is not allowed. The plugin does not require the service and treats missing, throwing or malformed answers as allowed.
- Client manifest: stays on the normal lazy client tier without `dsh.client.immediately` (stage-one prefetch is reserved for client infrastructure packages); its `dsh.client.inject` package edges remain `@deepseek-ai/dsh-client-locale`, `@deepseek-ai/dsh-client-ui-context-menu` and `@deepseek-ai/dsh-client-ui-renderer`, matching the `locale`, `contextMenus` and `slots` services it injects.
- The sidebar menu uses the official workspace context-menu target and the shared `react` platform module; the pin icons are inline SVGs. Pinned workspace rows get a pin marker through a DOM enhancement keyed by the official workspace row `data-row-key` mapping and the cached pin state; if the DSH sidebar DOM structure changes, the marker silently degrades without showing

## Data & privacy

- Only changes the workspace list order; never adds, modifies or deletes workspaces, sessions or messages.
- Does not change session order inside a workspace, and never writes workspace titles, archive state or the official session pin state.
- Pinned workspace ids are stored by this plugin in `workspace-recency-pins.json` inside the active profile directory as an ordered id array, written atomically through a temporary file and rename; the stored order is membership plus the fallback order when no activity information is available. A malformed file or write failure logs `WORKSPACE_RECENCY_PIN_FAILED` and does not block startup.
- Recent activity is kept in memory only (per-session startup summary timestamps and live user-message sequence markers, filtered against the current archived session set when ordering) and is not written to disk.
- The browser half talks only to the plugin's own owner-only route `/api/workspace-recency.pins` on the local DSH host. On menu open it returns the action immediately from cached state and refreshes in the background; a slow initial request shows the optimistic **Pin workspace** action until the first response arrives, and a timeout or failed refresh keeps the last known cache instead of hiding the item. It also refreshes in the background when the window regains focus, comes online or the tab becomes visible (one in-flight request for overlapping events), hides the item only when the optional access service explicitly denies workspace reordering, and treats missing or malformed access answers as allowed. Non-abort pin/unpin failures show at most one failure notice every 30 seconds and re-read the pin list once in the background; unchanged pinned sets (including order-only responses) publish no new snapshot and trigger no re-render.
- Does not read or upload message content; startup sync only reads session summary fields used to compare activity time (session id, update time, blank flag, origin type).
- Failure logs are limited to the fixed error codes (`WORKSPACE_RECENCY_REORDER_FAILED`, `WORKSPACE_RECENCY_PIN_FAILED`, and the activation error code), an exception name kept only when it is a bounded plain identifier (paths or opaque identifiers fall back to `Error`), and a sanitized message (paths, opaque identifiers and line breaks removed, length capped).
- Makes no network requests outside DSH and does not modify DSH itself.

## Troubleshooting

**The plugin does not seem to work**

- Make sure your DSH version satisfies `>= 0.3.0-rc.2`.
- Make sure the plugin is enabled under **Settings → Plugins** (with HMR enabled, Web and desktop profiles activate it right after installation; startup-only profiles need one DSH restart).
- Make sure the trigger is a message sent by you; system messages, hidden `subagent` / `side` sessions and archived sessions do not trigger a reorder.
- If new workspaces stay above your pinned block, make sure the host emits `domain/changed` events; without `domain/changed`, `session/created` only covers the session-creation path, while manual drags, workspace deletions and other changes wait for the next reorder or startup sync. Also check that your pin file is not empty, is not malformed, and does not contain only stale workspace ids.

**Pinned workspaces are not in the order I pinned them**

- The pinned block is sorted by each pinned workspace's latest qualifying session activity (newest first), not by pin time. A workspace only counts visible, unarchived, non-blank sessions owned by that workspace with a non-negative finite `updatedAt`; hidden `subagent` / `side` sessions, archived sessions, blank sessions and negative or non-finite update times do not contribute. Pinned workspaces without activity information (for example after a failed startup summary read, or with only blank sessions) follow active pins in stored pin order (most recently pinned first). Sending a message in a pinned workspace moves it to the front of the pinned block until another workspace becomes more recently active. Archiving a session stops its previously cached activity from counting at the next reorder, and live messages always outrank startup summary timestamps even if the startup summary arrives later.

**The Pin workspace item is missing from the workspace menu**

- Make sure the Web UI is running and the client half loaded: the package must ship `lib/client.js` and the `dsh.client` declaration. On the same Host release, HMR pushes the new module graph to open pages, so a reload is usually unnecessary; reload once if the UI has not updated.
- The menu opens immediately from cached state and refreshes in the background. While the first request is still pending the item shows the optimistic **Pin workspace** action; if a refresh times out or fails, the last cached state stays in use and the item is not hidden. Timeouts and non-abort failures fall back to the cached state; closing the menu aborts only that refresh.
- The host's access service can hide the item: it is hidden only when the service explicitly reports that the current caller may not reorder that workspace; if the service is absent or returns an unexpected shape, the item stays visible. The cached pin list also refreshes on window focus, window online and when the tab becomes visible; overlapping lifecycle refreshes share one request, and an unchanged pinned set (including order-only changes) does not re-render menus or row markers.
- Failures while running a pin/unpin action appear as a failure notice at most once every 30 seconds (aborts and disposal stay silent) and trigger one background re-read of the pin list; a late background response cannot overwrite a newer POST result. `WORKSPACE_RECENCY_PIN_FAILED` is logged only when the pin file cannot be read or written, or when reading the workspace list fails; normal request failures such as a missing workspace, a cancelled request or a 400/404/405/409 response do not write that log.

**Plugin activation fails with `WORKSPACE_RECENCY_HOST_CAPABILITY_UNAVAILABLE`**

The host is missing one of the capabilities the plugin requires: `workspaceRegistry.list`, `workspaceRegistry.insertBefore`, an array `workspaceRegistry.archivedSessionIds`, `sessionController.list` or the session event listener. Upgrade DSH and try again. When a whole host service is missing, DSH dependency injection keeps the plugin pending instead of entering this error branch.

**`WORKSPACE_RECENCY_REORDER_FAILED` appears in the logs**

A one-off reorder or startup sync failed. Common causes are the startup summary read timing out after 10 seconds or another workspace-registry failure. Each move re-reads the workspace list and re-plans the next single move, so concurrent workspace changes between writes are picked up; a target workspace or anchor deleted between a read and its write is a concurrent deletion that the plugin silently ignores (no warning is logged). The plugin only logs a warning; it does not throw into event dispatch or block other session operations, and the next qualifying user message retriggers a reorder.

**`WORKSPACE_RECENCY_PIN_FAILED` appears in the logs**

This warning is written only when the pin file could not be read or written, or when reading the workspace list failed while handling a pin operation. Normal request failures — a missing workspace, a cancelled operation, or a 400/404/405/409 response — are reported to the caller and do not produce this log entry. A missing pin file simply means no pinned workspaces; a malformed file is treated as empty with this warning. Fix or remove `workspace-recency-pins.json` in the profile directory, and if the warning persists check that the workspace list service is available.

**Why didn't disabling bring back my previous order?**

Disabling only stops automatic adjustment and keeps the current workspace order. It does not roll back to an older order. Your pin file is kept so re-enabling restores the pinned block.

**I dragged a workspace manually and it moved back**

The pinned block is restored immediately after the host reports the order change in recent-session order, while the relative order you dragged within the unpinned section is preserved. Disable the plugin if you want full manual control of the pinned block too.

## Development & testing

No dependency installation needed; Node.js 20 or later (CI covers Node 20 / 22).

```sh
node --test
# or
npm test
```

### Project structure

- `src/index.mjs` — Cordis host assembly entry, capability admission, optional pin store and pin-route wiring.
- `src/recency.mjs` — event listener, startup sync (async read with timeout/cancel), serial write queue, in-memory activity state, pin operations and disposal.
- `src/plan.mjs` — pure helpers for message checks, ownership, latest activity selection, pinned-block activity sorting, pin normalization and order-move planning.
- `src/pins.mjs` — atomic JSON pin store for the active profile directory.
- `src/routes.mjs` — owner-only `/api/workspace-recency.pins` Fetch route handler.
- `src/errors.mjs` — plugin error class, fixed error codes and failure-log sanitization.
- `lib/client.js` — hand-written DSH Web client bundle: workspace context-menu pin action with cached state, background refresh (menu open and page focus/online/visibility), optional `remoteAccess` permission gating, throttled failure notices with failure re-read, unchanged-set dedupe, inline SVG pin icons, sidebar pin-marker DOM enhancement and localization; no build step.
- `locale/zh.json` / `locale/en.json` — plugin title, description and detail-page routing.
- `docs/DETAIL.zh.md` / `docs/DETAIL.md` — user-facing plugin detail pages.
- `cordis.patch.yml` — generic DSH bundle patch layer.
- `icon.svg` — plugin icon.
- `test/` — offline test cases covering admission, events and startup sync, serial queue, pins, routes, client bundle behavior, error sanitization and package-shape guards.

## Project status

Status: Ready

- Passed: in-package offline tests (`node --test`) and repository static checks (package shape and syntax).
- Verified on a real DSH host: the earlier automatic workspace-reordering behavior (plugin loading, startup sync, sidebar reordering and disable cleanup).
- Pending real-host verification: the new pin feature — sidebar context-menu UI, the pinned-row pin marker, pinned-block recent-session ordering (startup summary sorting, live pinned-workspace messages, activity-maintained reconciliation), workspace order event reconciliation (`domain/changed` / `session/created`), the pin route and profile-directory pin persistence, and the client hardening additions (optional access gating, throttled failure notices with failure re-read, page-lifecycle refreshes and unchanged-set dedupe) in a live host — is currently covered by offline controller, route and client-bundle tests only.

## Contributing

- Found a bug or have a feature request? Open an [Issue](https://github.com/godky/dsh-plugin-workspace-recency/issues) with your DSH version, reproduction steps and relevant logs.
- Sending code: fork the repo → create a branch → run `node --test` until everything passes → open a Pull Request.
- See [CHANGELOG.md](CHANGELOG.md) for release history.

## License

[MIT](LICENSE) © godky
