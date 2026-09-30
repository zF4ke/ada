# Devices and sync

## Set up your laptop

1. Run Setup on both PCs. Choose **Client + Server** on the laptop if you want its knowledge available while the desktop is offline.
2. Connect Tailscale on both PCs.
3. Open **Ada Server** from the Start menu, or **Devices** from Ada's sidebar.
4. On one PC, choose **Connect a device → Create code**. Paste that code into the other PC's connection form.
5. Set the sync frequency in the paired device's row. The first sync copies all knowledge and files.

**Client only** connects to a remote server and needs that server online. Create a code on the server and paste it into the client's Devices view. It does not keep an independent knowledge replica. Closing the client leaves tasks running on the server.

A fresh client-only installation opens Devices for pairing. Attachments upload to the server before delivery. Tools execute on that server. Explorer cannot reveal a remote host's stored files; use a PC with an independent synced server for local access to those files.

The server manager's **Settings** view controls startup at login, device connections, and server start/stop. A manual stop stays stopped until you start it again. To keep sync available after closing the UI, leave the server running.

When updating, Setup selects the components already installed. Uncheck a component to leave its current code in place. Unchecking does not uninstall it.

## How syncing works

Each Ada server owns its SQLite database, task runtime, model credentials, and files. Paired servers exchange knowledge through an authenticated listener bound to their Tailscale address. A client-only installation connects to a selected server through that listener. The conversation API continues to bind to loopback.

Knowledge sync transfers sources, interpretations, relationships, experiences, revision history, and attached files. Experience provenance is retained as archival evidence; imported experiences cannot create executable tasks. Tasks, provider credentials, application installations, and machine settings stay local.

Revision and record identities survive transfer. Merge compares revision ancestry, including explicit merge parents. Independent edits to different records combine. Concurrent edits to the same record retain both versions for owner review. Conflicting records and their dependent knowledge are excluded from automatic retrieval until resolved. Resolving a conflict creates a revision descended from both versions.

Deletion markers are exchanged even if the receiver has never seen the record. Received deletions use Ada's existing erasure flow for local records. Old snapshots cannot restore deleted records or their derivatives. Source identity hashes prevent deleted external sources from being reimported through the same identity.

The first sync transfers all knowledge. Subsequent polls compare change sequences and transfer a knowledge snapshot when needed. Snapshots use a dedicated SQLite format and stream to a temporary file. Files transfer separately, only when missing, and their hashes are checked. This implementation transfers a full knowledge snapshot after a change; it does not yet send revision deltas.

Each peer has a sync interval and pause control. Offline failures retry automatically. Peers remain visible when offline. Sync needs both servers online at the same time: Tailscale provides the connection, not storage for an offline receiver. A paused peer can be synced manually.

Pairing uses a one-use code that expires after ten minutes. Requests must originate from the paired Tailscale address and present that peer's secret. Tokens and machine credentials are excluded from UI state and snapshots. The listener rejects browser-origin requests. Tailnet access rules can further restrict which devices reach the listener.

The server manager shares the client's renderer tokens and controls. Closing it leaves the server running. Setup detects installed roles and can install or update the client, server, or both. Unselected installed components are retained. A fresh client-only installation has no local server runtime.

## Replace a server PC

Use **Settings → Move this server** to transfer a home into a new installation. It includes task history, checkpoints and source history, which periodic knowledge sync keeps local. The old server stays stopped, and unfinished work arrives paused. [Move and recovery instructions](guide/moving-server.md).
