# dsh-plugin-workspace-recency

**Your most recently active workspace, always first — and the ones you pin, always on top.**
*Moves the workspace of your most recently active session to the top of the DSH workspace list, and lets you pin workspaces from the sidebar.*

**English** | [简体中文](README.zh.md)

[![CI](https://github.com/godky/dsh-plugin-workspace-recency/actions/workflows/ci.yml/badge.svg)](https://github.com/godky/dsh-plugin-workspace-recency/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-plugin-workspace-recency.svg)](https://www.npmjs.com/package/dsh-plugin-workspace-recency)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

When you have a lot of workspaces, the one you are actually using sinks to the bottom of the list. This plugin watches your session activity: send a message in a workspace and it automatically moves that workspace to the top of the sidebar workspace list; on every DSH launch, it also sorts once by the most recent user session activity. You can also pin workspaces so they stay in a fixed top block no matter how active other workspaces are. No configuration required — install and go.

> It only changes the order of the workspace list. Your workspaces, sessions and messages stay untouched.

## What it looks like

| Order | Before | After sending a message in "current-project" |
| --- | --- | --- |
| 1 | Old project A | **current-project** |
| 2 | Old project B | Old project A |
| 3 | **current-project** | Old project B |
| 4 | Old project C | Old project C |

With pinned workspaces, the pinned block always leads:

| Order | Workspaces | Pinned? |
| --- | --- | --- |
| 1 | Pinned project B | pinned |
| 2 | Pinned project A | pinned (pinned earlier) |
| 3 | **current-project** | unpinned, active |
| 4 | Old project C | unpinned |

## Features

- **Move to top on message**: send a user message in a session and its workspace moves to the front of the unpinned workspaces.
- **Pin workspaces from the sidebar**: right-click a workspace row (or open its `…` menu) and choose **Pin workspace** / **Unpin workspace**, using the same pin icon and menu styling as session pinning. Pinned workspaces form the leading block in most-recently-pinned order; activity never reorders them. Unpinning moves the workspace into the unpinned ordering while any remaining pinned block stays at the top. Pinned workspaces also show an inline pin marker on their sidebar row; it is a best-effort DOM enhancement that silently hides itself if the DSH sidebar DOM structure changes.
- **Tidy up on launch**: on every DSH launch, the pinned block is restored to the top and the most recently active unpinned workspace is placed first in the unpinned section.
- **Stable under rapid messages**: reorders run serially in arrival order, so rapid consecutive messages settle on the last active workspace.
- **Order only, no data changes**: workspace titles, session ownership, archive state and the official session pin state are untouched, and sessions inside a workspace keep their order. Pin state is stored by this plugin in its own profile file.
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

Restart DSH after installation to activate the plugin.

### Uninstall

```sh
dsh plugin --profile <profile> remove dsh-plugin-workspace-recency
```

## Usage

The plugin is enabled by default after installation and needs no configuration.

1. Confirm the plugin is enabled under **Settings → Plugins**.
2. **Pin a workspace**: right-click a workspace row in the sidebar (or open its `…` menu) and choose **Pin workspace**. The workspace moves to the top of the pinned block and shows the filled pin icon in the menu; choose **Unpin workspace** to release it.
3. Create or continue a session in an unpinned workspace and send a message; that workspace moves to the top of the unpinned section, right after the pinned block.
4. **Manual drags**: while enabled, dragging keeps the pinned block automatically at the top and preserves the relative order you set inside the unpinned section. To take full manual control including the pinned block, disable the plugin under **Settings → Plugins**; the plugin keeps the current order, stops adjusting automatically, and keeps the saved pin list for when it is enabled again.

## Behavior rules

| Scenario | Behavior |
| --- | --- |
| Send a user message in an unpinned workspace | The workspace owning that session moves to the front of the unpinned section (after the pinned block) |
| Send a user message in a pinned workspace | No order change; the pinned block keeps its pin order |
| Rapid consecutive messages | Reorders run serially; the last active unpinned workspace ends up first in the unpinned section |
| Pin a workspace | Prepends it to the pinned list and moves it to the very top; saved to disk before the order write |
| Unpin a workspace | Removes it from the pinned list; the workspace joins the unpinned ordering and any remaining pinned block stays at the top |
| Pinned workspace marker | Pinned workspace rows show an inline-SVG pin marker next to the title, driven by cached `pinnedWorkspaceIds` without intercepting row clicks, drags, context menus or the new-session button; it updates on pin/unpin and background refreshes, is removed from non-pinned rows, and silently degrades (no marker) if the DSH sidebar DOM structure changes |
| Start DSH | Restores the pinned block, asynchronously reads session summaries (10s abortable timeout) and moves the most recently active unpinned workspace forward once; only a qualifying visible, non-hidden, unarchived user message that belongs to a workspace cancels the startup sync — hidden, archived and unowned messages are ignored and do not affect it |
| Hidden `subagent` / `side` sessions | Ignored |
| Archived sessions | Ignored |
| Sessions not owned by any workspace | Ignored |
| Workspace already first in its section | No write |
| `blank` sessions (startup sync only) | Not counted |
| `rewind` sessions (startup sync only) | Counted like ordinary sessions |
| New / created workspace | The host prepends new workspaces; the plugin immediately restores the pinned block to the top and places the new workspace first in the unpinned section (after the pinned block) |
| Manual drag | The host's order change immediately restores the pinned block to the top; the dragged relative order inside the unpinned section is preserved |
| Workspace deleted | The host order change is reconciled immediately so the remaining pinned block stays on top; stale pin ids are ignored and pruned on the next pin write |
| Disable / uninstall | Removes the event listeners (`session/event`, `domain/changed`, `session/created`) and client menu contribution, aborts startup sync and discards queued tasks; keeps the current workspace order, pin file and does not roll back to an older order |

## Compatibility

- DSH `>= 0.3.0-rc.2` (declared in `package.json` under `engines.dsh`)
- Host + Web client plugin: the browser half is the prebuilt lazy-CJS bundle `lib/client.js`; no build step is required after install
- Zero third-party runtime dependencies
- Requires the `workspaceRegistry` and `sessionController` services and the `session/event` listener from the DSH host
- Listens to the host's `domain/changed` event for workspace order changes; `session/created` is an additional fallback that only covers the session-creation path (for example a new workspace plus its blank session). On hosts without `domain/changed`, manual drags, workspace deletions and other order changes are corrected only by a later reorder or startup sync; event-triggered reconcile tasks yield one macrotask before reading so the registry state is published (startup sync and direct user-message tasks are not delayed)
- Optional host services: `profileContext` (where pins are stored) and `connection` (pin HTTP route for the sidebar menu); without them the core auto-ordering still works
- The sidebar menu uses the official workspace context-menu target and the shared `react` platform module; the pin icons are inline SVGs. Pinned workspace rows get a pin marker through a DOM enhancement keyed by the official workspace row `data-row-key` mapping and the cached pin state; if the DSH sidebar DOM structure changes, the marker silently degrades without showing

## Data & privacy

- Only changes the workspace list order; never adds, modifies or deletes workspaces, sessions or messages.
- Does not change session order inside a workspace, and never writes workspace titles, archive state or the official session pin state.
- Pinned workspace ids are stored by this plugin in `workspace-recency-pins.json` inside the active profile directory, written atomically through a temporary file and rename. A malformed file or write failure logs `WORKSPACE_RECENCY_PIN_FAILED` and does not block startup.
- The browser half talks only to the plugin's own owner-only route `/api/workspace-recency.pins` on the local DSH host. On menu open it returns the action immediately from cached state and refreshes in the background; a slow initial request shows the optimistic **Pin workspace** action until the first response arrives, and a timeout or failed refresh keeps the last known cache instead of hiding the item.
- Does not read or upload message content; startup sync only reads session summary fields used to compare activity time (session id, update time, blank flag, origin type).
- Failure logs are limited to the fixed error codes (`WORKSPACE_RECENCY_REORDER_FAILED`, `WORKSPACE_RECENCY_PIN_FAILED`, and the activation error code), an exception name kept only when it is a bounded plain identifier (paths or opaque identifiers fall back to `Error`), and a sanitized message (paths, opaque identifiers and line breaks removed, length capped).
- Makes no network requests outside DSH and does not modify DSH itself.

## Troubleshooting

**The plugin does not seem to work**

- Make sure your DSH version satisfies `>= 0.3.0-rc.2`.
- Make sure the plugin is enabled under **Settings → Plugins** and that you restarted DSH.
- Make sure the trigger is a message sent by you; system messages, hidden `subagent` / `side` sessions and archived sessions do not trigger a reorder.
- If new workspaces stay above your pinned block, make sure the host emits `domain/changed` events; without `domain/changed`, `session/created` only covers the session-creation path, while manual drags, workspace deletions and other changes wait for the next reorder or startup sync. Also check that your pin file is not empty, is not malformed, and does not contain only stale workspace ids.

**The Pin workspace item is missing from the workspace menu**

- Make sure the Web UI is running and the client half loaded: the package must ship `lib/client.js` and the `dsh.client` declaration. Reload the page after installing or updating the plugin.
- The menu opens immediately from cached state and refreshes in the background. While the first request is still pending the item shows the optimistic **Pin workspace** action; if a refresh times out or fails, the last cached state stays in use and the item is not hidden. Timeouts and non-abort failures fall back to the cached state; closing the menu aborts only that refresh. Failures while running a pin/unpin action appear as a failure notice. `WORKSPACE_RECENCY_PIN_FAILED` is logged only when the pin file cannot be read or written, or when reading the workspace list fails; normal request failures such as a missing workspace, a cancelled request or a 400/404/405/409 response do not write that log.

**Plugin activation fails with `WORKSPACE_RECENCY_HOST_CAPABILITY_UNAVAILABLE`**

The host is missing one of the capabilities the plugin requires: `workspaceRegistry.list`, `workspaceRegistry.insertBefore`, an array `workspaceRegistry.archivedSessionIds`, `sessionController.list` or the session event listener. Upgrade DSH and try again. When a whole host service is missing, DSH dependency injection keeps the plugin pending instead of entering this error branch.

**`WORKSPACE_RECENCY_REORDER_FAILED` appears in the logs**

A one-off reorder or startup sync failed. Common causes are the startup summary read timing out after 10 seconds or another workspace-registry failure. A target workspace deleted between reading the registry list and writing the order is a concurrent deletion that the plugin silently ignores (no warning is logged). The plugin only logs a warning; it does not throw into event dispatch or block other session operations, and the next qualifying user message retriggers a reorder.

**`WORKSPACE_RECENCY_PIN_FAILED` appears in the logs**

This warning is written only when the pin file could not be read or written, or when reading the workspace list failed while handling a pin operation. Normal request failures — a missing workspace, a cancelled operation, or a 400/404/405/409 response — are reported to the caller and do not produce this log entry. A missing pin file simply means no pinned workspaces; a malformed file is treated as empty with this warning. Fix or remove `workspace-recency-pins.json` in the profile directory, and if the warning persists check that the workspace list service is available.

**Why didn't disabling bring back my previous order?**

Disabling only stops automatic adjustment and keeps the current workspace order. It does not roll back to an older order. Your pin file is kept so re-enabling restores the pinned block.

**I dragged a workspace manually and it moved back**

The pinned block is restored immediately after the host reports the order change, while the relative order you dragged within the unpinned section is preserved. Disable the plugin if you want full manual control of the pinned block too.

## Development & testing

No dependency installation needed; Node.js 20 or later (CI covers Node 20 / 22).

```sh
node --test
# or
npm test
```

### Project structure

- `src/index.mjs` — Cordis host assembly entry, capability admission, optional pin store and pin-route wiring.
- `src/recency.mjs` — event listener, startup sync (async read with timeout/cancel), serial write queue, pin operations and disposal.
- `src/plan.mjs` — pure helpers for message checks, ownership, latest active selection, pin normalization and order-move planning.
- `src/pins.mjs` — atomic JSON pin store for the active profile directory.
- `src/routes.mjs` — owner-only `/api/workspace-recency.pins` Fetch route handler.
- `src/errors.mjs` — plugin error class, fixed error codes and failure-log sanitization.
- `lib/client.js` — hand-written DSH Web client bundle: workspace context-menu pin action with cached state and background refresh, inline SVG pin icons, sidebar pin-marker DOM enhancement and localization; no build step.
- `locale/zh.json` / `locale/en.json` — plugin title, description and detail-page routing.
- `docs/DETAIL.zh.md` / `docs/DETAIL.md` — user-facing plugin detail pages.
- `cordis.patch.yml` — generic DSH bundle patch layer.
- `icon.svg` — plugin icon.
- `test/` — offline test cases covering admission, events and startup sync, serial queue, pins, routes, client bundle behavior, error sanitization and package-shape guards.

## Project status

Status: Ready

- Passed: in-package offline tests (`node --test`) and repository static checks (package shape and syntax).
- Verified on a real DSH host: the earlier automatic workspace-reordering behavior (plugin loading, startup sync, sidebar reordering and disable cleanup).
- Pending real-host verification: the new pin feature — sidebar context-menu UI, the pinned-row pin marker, workspace order event reconciliation (`domain/changed` / `session/created`), the pin route and profile-directory pin persistence in a live host — is currently covered by offline controller, route and client-bundle tests only.

## Contributing

- Found a bug or have a feature request? Open an [Issue](https://github.com/godky/dsh-plugin-workspace-recency/issues) with your DSH version, reproduction steps and relevant logs.
- Sending code: fork the repo → create a branch → run `node --test` until everything passes → open a Pull Request.
- See [CHANGELOG.md](CHANGELOG.md) for release history.

## License

[MIT](LICENSE) © godky
