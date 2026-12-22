# Recent Workspace First

Keeps your most recently active workspace at the top of the sidebar, and pins favorite workspaces in a fixed top section.

## Features

- **Move to top on message**: send a user message in a workspace and it moves to the front of the unpinned workspaces.
- **Pin workspaces**: right-click a workspace row (or its "..." menu) and choose **Pin workspace**; pinned workspaces always lead in most-recently-pinned order with the official pin icon. **Unpin workspace** returns a workspace to the unpinned section while remaining pins stay on top.
- **New workspaces and drags**: new workspaces and order changes immediately restore the pinned section; a new workspace lands first in the unpinned section.
- **Tidy up on launch**: every DSH launch restores the pinned section and moves the most recently active unpinned workspace forward.
- **Order only**: sessions inside each workspace, workspace titles and archive state stay untouched. Disabling stops automatic adjustment and keeps the order; pins stay saved for the next enable.

## Usage

1. Make sure the plugin is enabled under Settings → Plugins.
2. Right-click a workspace row (or open its "..." menu) and choose Pin workspace / Unpin workspace.
3. A message in an unpinned workspace moves it to the top of the unpinned section; messages in a pinned workspace do not change the pinned order.
4. Dragging keeps the pinned section on top; disable the plugin under Settings → Plugins for fully manual control.
