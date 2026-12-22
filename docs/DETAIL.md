# Recent Workspace First

Pins your active workspace on top and favorites in a top section.

## Features

- **Move to top**: a message moves its workspace to its section's front.
- **Pin workspaces**: use **Pin workspace** / **Unpin workspace** in the row menu. Pinned workspaces lead in recent-session order (non-negative finite update times count); pins without activity follow (recently pinned first). Unpinning puts it first among unpinned; other pins stay sorted.
- **Permissions and failures**: access denial hides the item; failed pin/unpin requests show at most one notice per 30 seconds and re-read the pin list; aborts are silent.
- **Page refreshes**: focus, online or visible-tab changes refresh the pin list; unchanged pinned sets (even reordered) trigger no re-render.
- **New workspaces and drags**: order changes restore pinned order; new workspaces land first among unpinned ones.
- **Launch**: restores the pinned section in recent-session order and moves the latest active unpinned workspace first; unreadable summaries keep stored pin order.
- **Order only**: sessions, titles and archive state stay untouched; disabling keeps order and saved pins.

## Usage

1. Enable the plugin under Settings → Plugins.
2. Use the row menu to pin or unpin; pinned rows show a pin marker (hidden if the sidebar DOM changes).
3. Messages reorder their section as above.
4. Dragging keeps the pinned section sorted; disable the plugin for manual control.
