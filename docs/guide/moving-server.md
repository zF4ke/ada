# Move Ada Server to another PC

Use **knowledge sync** when both PCs should keep their own assistant while either is offline. Use **Move this server** when replacing the PC that owns your tasks and runtime.

## Move the home

1. Install the same Ada release on the new PC with **Server** or **Client + Server**.
2. Let Ada finish interpreting saved inputs and settling any runtime switch. Resolve unfinished external actions. Then open **Ada Server → Settings** on the old PC and stop the background server.
3. Open **Move this server → Export home**. Choose a folder outside Ada's data folder.
4. Copy the complete `Ada-home-<id>` folder to the new PC through Tailscale or a trusted drive. It contains private knowledge and files and is not encrypted at rest.
5. On the new PC, stop Ada Server, then choose **Move this server → Import home** and select that folder.
6. Start the new server. Connect your models and devices on this PC, then resume the tasks and schedules you want to continue.

The old server stays stopped after export. A retained transfer receipt prevents automatic startup and duplicate task execution. If you abandon the move before using the new home, choose **Cancel move** and delete its transferred copies before restarting the old server.

## What moves

| Retained | Needs setup on the new PC |
| --- | --- |
| Original notes, revisions, relationships and deletion markers | Model sign-in and protected API keys |
| Tasks, progress, decisions, attempts and Stop intent | Device pairing and startup settings |
| Attached files, workspaces and checkpoints | Files and applications outside Ada |
| Selected releases, evaluations, source commits and candidate branches | Build dependencies, installed again when needed |

Unfinished tasks and active schedules arrive paused. Completed and stopped tasks retain their state. Ada reports its new execution host and workspace in task context; historical observations keep their original meaning.

Managed asset paths and Git worktree references change to the new location. The new PC's installed app becomes the recovery launcher. Machine-bound credentials and local connection tokens are excluded from the transfer. A developer checkout becomes a managed checkout on the new PC.

## Verification and recovery

Export requires exclusive coordinator and runtime-switch ownership. Every transferred file has a size and SHA-256 fingerprint. Ada checks the complete inventory, SQLite integrity, referenced assets and supported schema before importing.

Import requires a new server. It refuses to replace existing notes, tasks or deletion history. Combining two existing servers belongs to knowledge sync; home migration does not merge executable task state.

If import is interrupted, startup stays blocked. Choose **Finish import** and select the same unchanged transfer to resume. After a completed import, importing that transfer again leaves newer data and Stop intent intact.

Keep the transfer until the new server and its selected release work. This move preserves recorded state; it cannot move an open browser session or undo actions already performed outside Ada.

[Knowledge sync](../devices.md) | [Recovery and self-change](recovery.md) | [Server setup](server-setup.md)
