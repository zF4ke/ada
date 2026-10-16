# Move a server to a new PC

Use this when replacing the PC that owns your tasks. Use [knowledge sync](../devices.md) when both PCs should remain independent.

Encrypted homes cannot currently be exported or imported. If you enabled [data protection](data-protection.md), this procedure is unavailable. Paired knowledge sync remains supported and does not move the complete task runtime.

## Move the home

1. Install the same Ada release on the new PC with Server enabled.
2. Let the old server settle saved inputs and external actions. Stop it in **Ada Server**.
3. Open **Move this server > Export home** and choose a folder outside Ada's data folder.
4. Copy the complete transfer folder to the new PC through a trusted connection or drive.
5. Stop the new server, choose **Import home** and select that folder.
6. Start the new server, reconnect accounts and devices, then resume the work you want.

The transfer contains private data and is not encrypted at rest. Keep it until the new home is verified.

## What moves

| Preserved | Set up again |
| --- | --- |
| Notes, revisions, relationships and deletion markers | Provider sign-in and machine-protected keys |
| Task history, workspaces, checkpoints and Stop intent | Device pairing and startup settings |
| Managed files, source commits and releases | External files, applications and build dependencies |

Unfinished tasks and active schedules arrive paused. The old server stays stopped so both homes cannot execute the same work.

## If the move is interrupted

Choose **Finish import** with the same unchanged transfer. Ada checks its inventory, file hashes, database and supported schema before activation.

Import requires a new server. It does not merge two existing task runtimes. If you abandon the move, cancel it and remove transferred copies before restarting the old server.
