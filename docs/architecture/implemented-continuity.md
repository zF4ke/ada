# Durable conversation and reconnects

The desktop can close while the server continues working. Drafts, pending commands and dismissed views belong to the client. Sources, tasks and execution receipts belong to the server.

## Delivery without duplicate work

Submitting creates a stable command identity in the local outbox. The server commits the source and receipt together. Retrying identical content under that identity returns the same receipt; different content conflicts.

HTTP responses and committed events merge by identity. A reconnect starts from a consistent snapshot and replays events after its sequence. A lost response therefore does not create another message or task. Slow event readers reconnect instead of accumulating unlimited pending notifications.

Local writes use serialized atomic replacement. A failed save remains visible and preserves the draft. Quitting does not bypass unfinished local writes.

## Process boundaries

A single local coordinator owns the data directory. Connection metadata includes a fresh instance identity and bearer token. Electron main owns credentials; the sandboxed renderer receives a narrow preload API. The loopback server rejects browser-origin requests.

Startup and reconnect distinguish a stale descriptor, a live instance and an unavailable server. Recovery reconciles recorded intent and attempts before scheduling more effects. Native model sessions are disposable caches; canonical sources and tool observations survive their loss.

Source: [client](../../apps/desktop/src/conversation.ts), [local state](../../apps/desktop/src/local-state.ts), [HTTP](../../apps/server/src/http.ts), [persistence worker](../../apps/server/src/worker.ts). See [recovery](../guide/recovery.md) and [context continuity](implemented-retrieval.md).
