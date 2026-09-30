# Independent knowledge replicas

Each Ada server owns its task runtime and knowledge database. Servers exchange portable knowledge snapshots over Tailscale rather than sharing a live SQLite file or forwarding all writes to one always-online host. This lets each PC keep learning while the other is offline, at the cost of explicit revision merging and owner review of concurrent edits.

Task execution and credentials remain local. Imported experiences preserve historical evidence without creating runnable tasks. Deletion markers take precedence over old snapshots. See [Devices and sync](../devices.md) for the protocol and operating instructions.
