# Recent Workspace First

Keeps your most recently active workspace at the top of the sidebar and pins favorites in a fixed top section.

## Features

- **Move to top on message**: a message in an unpinned workspace moves it to the front of the unpinned section; in a pinned workspace it moves to the front of the pinned section.
- **Pin workspaces**: use the workspace row menu to choose **Pin workspace** or **Unpin workspace**. Pinned workspaces lead in recent-session order (newest qualifying session first); pins without activity info follow active pins in most-recently-pinned order. Unpinning puts the workspace first in the unpinned section while remaining pins stay sorted on top.
- **New workspaces and drags**: order changes restore the pinned section in recent-session order; new workspaces land first in the unpinned section.
- **Launch**: each launch restores the pinned section in recent-session order and moves the latest active unpinned workspace forward; if summaries cannot be read, stored pin order is kept.
- **Order only**: sessions, titles and archive state stay untouched. Disabling stops automatic adjustment and keeps the order and saved pins.

## Usage

1. Enable the plugin under Settings → Plugins.
2. Use the workspace row menu to pin or unpin; pinned rows show a pin marker (hidden if the sidebar DOM changes).
3. Messages reorder their section as above.
4. Dragging keeps the pinned section sorted on top; disable the plugin for full manual control.
