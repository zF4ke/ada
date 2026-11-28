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

## Follow sync progress

Each paired server shows **Sending** and **Receiving** below the device row, without opening its details. The arrow identifies the direction, the bar shows transferred data and the counter shows bytes against the known total. Both directions can run at the same time. While Devices is open, status refreshes about once a second.

![Example sync progress with a partial outgoing transfer and incoming data still being applied](images/sync-progress.png)

The capture uses example data. Receiving all bytes still shows **Applying knowledge** until the merge finishes.

Sync first checks for changes and prepares a knowledge snapshot. During that snapshot, the counter covers memory data. Ada then checks which attached files are already present and verified. Once that check finishes, the total includes the snapshot plus only the missing attachments. The total can increase at that point; it is not the database size or all attachment storage. Preparing and checking stages stay indeterminate when no meaningful total is known.

Reaching the byte total means the data arrived, not that sync finished. Status continues through file verification and applying knowledge. The sending PC shows when the other PC is applying changes and marks completion after that PC confirms its merge. A failure keeps the transferred count and explains the interruption.

Counters describe the latest attempt in this server session and reset on a new attempt. They count snapshot and attachment payload bytes, excluding HTTP and Tailscale overhead. Restarting the server clears this temporary display, while retained sync state and knowledge remain. Update both PCs for full sender-side stages and totals; an older peer can still transfer knowledge without those progress receipts.

## What travels

| Synced knowledge | Stays on its host |
| --- | --- |
| Sources, interpretations and relationships | Executable tasks and schedules |
| Revisions, deletion markers and experience evidence | Provider credentials and model sign-in |
| Managed attached files | Applications and machine settings |

Historical task experience can travel as evidence. It cannot start executable work on the other server.

Sync preserves each revision's identity and original saved date, including an imported source's own date when available. Receiving an old note does not give it today's date or move it above newer notes. Repeating a transfer does not create another revision. Ada records the arrival separately for synchronization.

An actual edit or a revised interpretation gets its own revision and saved date. The earlier versions and source dates remain in revision history. Memory orders records by their current revision's saved date, so a real edit can move a record up the list.

Concurrent changes retain both versions for review. A conflict and its dependent knowledge stay out of automatic retrieval until resolved. Deletion markers travel too, so an older copy cannot silently restore deleted material.

## Client-only installations

A client uses its selected server's providers, files and tasks. That server must be online. Closing the client leaves server work running.

Tools execute on the server PC. A file path there is not a local Explorer path on the client. Use file delivery or an independent synced server when you need a local copy.

## Keep the server available

Settings > General controls whether Ada and its server start when you sign in. Ada Server controls manual start/stop. Closing its window leaves the server running. A manual stop remains stopped until you start it again.

To replace a PC, use [Move a server](guide/moving-server.md). Knowledge sync does not transfer an executable task runtime.
