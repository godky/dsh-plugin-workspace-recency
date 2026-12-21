# Recent Workspace First

When you have a lot of workspaces, the one you are actually using sinks to the bottom of the list. This plugin keeps the workspace with your most recent session activity at the top of the sidebar automatically.

## Features

- **Move to top on message**: send a message in a session and its workspace moves to the front of the workspace list.
- **Tidy up on launch**: on every DSH launch, the workspace with the latest user session activity is placed first.
- **Order only**: sessions inside each workspace keep their existing order and content, and workspace titles, archive state and pinned state are untouched. Disabling the plugin stops automatic adjustment and keeps the current workspace order.
- **Fail quietly**: if automatic adjustment fails, it only writes a log entry and does not get in your way.

## Usage

1. Make sure the plugin is enabled under Settings → Plugins (it is enabled by default after installation).
2. Create or continue a session in a workspace and send a message; that workspace moves to the top of the list.
3. To keep a manually dragged workspace order, disable this plugin under Settings → Plugins. The current order stays as is; if you re-enable it, the workspace moves to the front again on your next message or the next launch.
