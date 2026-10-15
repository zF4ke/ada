# Runtime and desktop boundaries

Ada has a standalone server, an Electron desktop and a shared typed protocol. The desktop can close while server work continues. Live data stays in the local application-data directory, outside the source checkout.

## Server and storage

The packaged Node runtime owns native SQLite dependencies independently of Electron's ABI. A persistence worker serializes database operations. WAL, foreign keys, durable receipts and verified asset writes protect acknowledged state within the tested failure model. Models and tools never hold an open write transaction.

Lexical and semantic indexes are rebuildable derivatives. Current source revisions and eligibility remain authoritative. A slow database operation can still delay other persistence requests; successful functional checks do not establish unlimited corpus scale.

## Desktop and connection

Electron main owns server credentials and the authenticated connection. The renderer is sandboxed behind a narrow preload bridge. Local state retains drafts, queued commands, preferences and dismissal. Server snapshots and events supply canonical conversation and task state.

The launcher distinguishes a live server from a stale connection descriptor. Login startup uses the same server ownership and recovery path. Hiding the desktop is different from stopping the server.

Native bounds and renderer layout have separate owners. Presentation coalesces measurement requests, retargets motion and respects manual resizing and reduced motion. Task-reader expansion preserves the window center. Native tests are needed for focus, edges and input behavior that browser-only checks cannot establish.

## Models and tools

Routes expose their actual capabilities, charging policy and account eligibility. Codex native sessions are inference caches; Ada owns tool admission and durable observations. OpenCode's client-specific execution boundary remains explicit. Local model loading is always manual.

Filesystem, shell, browser, desktop, toolkit and artifact adapters have distinct resource and recovery contracts. Discovering a skill does not grant its named tools. Public artifact adapters use Ada's managed Python packages and LibreOffice, with setup and capability receipts rather than a hidden private Codex runtime.

## Change and recovery

Self-change builds an isolated candidate from current adopted source, verifies affected behavior and switches at a safe handoff. Version reports identify the loaded server and desktop separately. A candidate must preserve newer adopted work before installation.

Checkpoints retain compatible database and asset references. Restore reconciles later controls, deletion and recorded effects. External actions may require observation or compensation; rollback does not make them disappear.

Source: [server HTTP](../../apps/server/src/http.ts), [desktop main](../../apps/desktop/src/main.ts), [presentation](../../apps/desktop/src/presentation.ts), [self-change](../../apps/server/src/self-change/development.ts). See [recovery](../guide/recovery.md), [model access](implemented-model-access.md) and [capabilities](../guide/capabilities.md).
