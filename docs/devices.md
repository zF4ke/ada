# Devices and sync

Use independent servers when both PCs should work offline. Use a client-only installation when one PC should use another server's knowledge and tasks.

The **Database** total includes the SQLite file and its current write-ahead log and shared-memory file. It excludes attachments, checkpoints and workspaces. The knowledge view reports attachment storage separately. An unavailable measurement is shown as unavailable, rather than zero.

## Connect two PCs

1. Install Ada on both PCs. Enable Server on each PC that needs its own retained knowledge.
2. Connect both to Tailscale.
3. Open **Devices**, or open **Ada Server** from the Start menu.
4. Create a connection code on one PC and enter it on the other.
5. Choose a sync interval for paired servers.

The code is temporary and single-use. Both servers must be online together to exchange data; Tailscale supplies the connection, not offline storage.

## What travels

| Synced knowledge | Stays on its host |
| --- | --- |
| Sources, interpretations and relationships | Executable tasks and schedules |
| Revisions, deletion markers and experience evidence | Provider credentials and model sign-in |
| Managed attached files | Applications and machine settings |

Historical task experience can travel as evidence. It cannot start executable work on the other server.

Concurrent changes retain both versions for review. A conflict and its dependent knowledge stay out of automatic retrieval until resolved. Deletion markers travel too, so an older copy cannot silently restore deleted material.

## Client-only installations

A client uses its selected server's providers, files and tasks. That server must be online. Closing the client leaves server work running.

Tools execute on the server PC. A file path there is not a local Explorer path on the client. Use file delivery or an independent synced server when you need a local copy.

## Keep the server available

Ada Server controls startup at login and manual start/stop. Closing its window leaves the server running. A manual stop remains stopped until you start it again.

To replace a PC, use [Move a server](guide/moving-server.md). Knowledge sync does not transfer an executable task runtime.
