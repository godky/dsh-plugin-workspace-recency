# Recent Workspace First

Keeps your most recently active workspace at the top of the sidebar, and pins favorite workspaces in a fixed top section.

## Features

- **Move to top on message**: send a user message in a workspace and it moves to the front of the unpinned workspaces.
- **Pin workspaces**: right-click a workspace row (or use its "..." menu) and choose **Pin workspace**; pinned workspaces always lead the list in most-recently-pinned order, with the official pin icon. **Unpin workspace** releases them.
- **Slash commands**: `/pin-workspace`, `/unpin-workspace` and `/pinned-workspaces` manage pins from the chat input.
- **Tidy up on launch**: every DSH launch restores the pinned section and moves the most recently active unpinned workspace forward.
- **Order only**: sessions inside each workspace, workspace titles and archive state stay untouched. Disabling stops automatic adjustment and keeps the order; pins stay saved for the next enable.

## Usage

1. Make sure the plugin is enabled under Settings → Plugins.
2. Right-click a workspace row (or open its "..." menu) and choose Pin workspace / Unpin workspace. Optionally use `/pin-workspace [name or path]`, `/unpin-workspace [name or path]`, or `/pinned-workspaces`.
3. A message in an unpinned workspace moves it to the top of the unpinned section; messages in a pinned workspace do not change the pinned order.
4. To keep a manually dragged order, disable the plugin under Settings → Plugins.
