# Move a server to a new PC

Use this when replacing the PC that owns your tasks. Use [knowledge sync](../devices.md) when both PCs should remain independent.

Encrypted homes use the same move workflow from 0.11.0. Keep the source home's master password available. Paired knowledge sync remains separate and does not move the complete task runtime.

## Move the home

1. Install the same Ada release on the new PC with Server enabled. Use a new server without existing notes, tasks or drafts. For an encrypted import, leave the new server's own data protection unset; the move brings the source home's protection and recovery password.
2. Let the old server settle queued inputs and external actions. Quit its desktop client, then stop the background server in **Ada Server**. Keep the manager open.
3. Open **Settings > Move this server > Export home**. For an encrypted home, enter its master password, then choose a folder outside Ada's data folder.
4. Copy the complete transfer folder to the new PC through a trusted connection or drive.
5. Quit the new PC's desktop client and stop its server in **Ada Server**. Choose **Import home**, enter the source home's master password if encrypted, and select the complete transfer folder.
6. Start the new server, reconnect accounts and devices, then resume the work you want.

An encrypted home's transfer protects every included file and its manifest, including workspaces and source history. The new PC unlocks it with the master password and saves a new Windows-protected copy of the data key. It does not copy the old PC's Windows credential blob. A home without data protection still creates a plaintext transfer containing private data. Keep the transfer until the new home is verified.

## What moves

| Preserved | Set up again |
| --- | --- |
| Notes, revisions, relationships and deletion markers | Provider sign-in and machine-protected keys |
| Task history, workspaces, checkpoints and Stop intent | Device pairing and startup settings |
| Managed files, drafts, source commits and releases | External files, applications and build dependencies |

Unfinished tasks and active schedules arrive paused. The old server stays stopped so both homes cannot execute the same work.

## If the move is interrupted

Choose **Finish import** with the same unchanged transfer. Ada checks its inventory, file hashes, database and supported schema before activation.

For an encrypted transfer, enter its master password again. Wrong passwords, changed files and inconsistent recovery records stop before publication. A partially published home stays blocked until the same verified transfer finishes. An export whose final folder publication failed keeps its staging copy and the old server stopped; cancel that move before trying a new export.

Import requires a new server. It does not merge two existing task runtimes. If you abandon the move, cancel it and remove transferred copies before restarting the old server.
