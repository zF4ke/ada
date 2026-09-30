# Implemented conversation continuity

This historical implementation report describes the initial capture slice. Later releases added interpretation, task execution, paged history and paired servers. Use the [conversation guide](../guide/conversation.md) and [device guide](../devices.md) for current behavior and the [verification guide](../guide/validation.md) for current evidence.

This is the first build slice, [durable conversation and desktop continuity](https://github.com/zF4ke/ada/issues/18). It implements capture and receipt, not model interpretation or task completion.

## Follow an input

1. React sends draft edits through a narrow preload bridge. Electron main serializes local file writes with flush and atomic replacement. A failed write remains visible; corrupt saved state is left untouched rather than reset silently.
2. Submitting creates a stable command identity in the local outbox and clears only the matching draft. Newly typed text is retained independently. The renderer cannot access server credentials or open arbitrary IPC channels.
3. Electron main sends the command to authenticated loopback HTTP. The server validates it and asks its persistence worker to capture the source.
4. One SQLite transaction inserts the original payload, source identity/revision, memory change, command receipt, and client event. Only after commit can HTTP return a saved receipt. Repeating an identical command returns that receipt; conflicting content under the same identity is rejected.
5. The desktop removes acknowledged outbox entries. HTTP results and server-sent events merge by command identity, so a repeated notification creates no extra message. A lost response is recovered by retry or snapshot reconciliation.
6. Reconnection loads a consistent snapshot and resumes committed events from its sequence. Subscriptions replay persisted rows, so a commit between snapshot and subscription is not lost. Slow readers reconnect rather than build an unbounded notification buffer.

## Process and storage boundaries

The packaged server uses Node 24.21.0, better-sqlite3 13.0.3, sqlite-vec 0.1.9, and SQLite 3.53.4. Startup verifies the loaded engine/extension and foreign keys. WAL and synchronous FULL protect acknowledged commits within SQLite's guarantees. A dedicated persistence worker keeps native synchronous calls off the HTTP event loop. Reads and writes share that worker in this first slice; indexing/read-worker scaling comes with the retrieval workload.

An OS-owned named pipe admits only one coordinator for the canonical local directory. It disappears on process exit, including a forced exit. The server publishes an atomically replaced connection descriptor with a random bearer token and instance identity. The desktop checks that identity rather than trusting a PID or stale descriptor. The listener accepts loopback connections only and refuses browser-origin requests. Renderer content is local, sandboxed, isolated, and restricted by CSP; credentials remain in main.

The desktop can exit independently of the detached server. Dismissal and quitting wait for local writes; a failed write keeps the window open and the latest draft available to retry. Repeated quit or close requests cannot bypass that wait. A live desktop reconnects or restarts a failed server with three bounded attempts before showing a persistent problem and Retry. A connection lasting at least 30 seconds resets the retry budget for a separate outage. There is no login service or independent crash supervisor yet. Those belong to the recovery ticket. [Task execution](implemented-work.md) describes the task recovery now implemented and its remaining limits.

## Migration and limits

The first runtime migration implements the record families needed for source capture. Migration 2 adds model configuration and attempts. Migration 3 adds work records and extends client events to include task updates without changing earlier input sequence numbers. A schema version newer than this executable is rejected. The planning SQL remains an executable proposal, not a migration runner.

The snapshot currently returns the retained conversation. Pagination and large-history rendering must be added before imported/long-history workloads are accepted. No automatic message pruning is introduced. Local outbox writes cover ordinary process restart; power-loss behavior of file replacement and the complete packaged recovery model still need separate fault testing. The full knowledge deletion/restore mechanism remains planned work.

The owner rejected the initial client's loose spacing, bottom composer, branding icon, and filler copy. The revised client starts with a top input, uses divided message rows, and fits the native window height to content with a retargetable spring. The input remains mounted and its top edge stays anchored unless the display work area requires repositioning. The preload exposes only a bounded height request; main owns native geometry. A ResizeObserver measures intrinsic composer/history sizes rather than the animated viewport. Long history scrolls after 420 CSS pixels. Reduced motion skips the spring, and direct native resizing interrupts it.

Windows 11 22H2 and later use native acrylic with a dark tint and fine edge reflection. Reduced transparency, high contrast, and older Windows versions use an opaque background. Renderer screenshots cannot establish the desktop effect, so native composition was also inspected over controlled warm and blue backgrounds. [Launcher research](../research/launcher-design.md) records the Raycast, Alfred, and Windows Command Palette references. Multiple panels, mixed DPI, sustained native motion assessment, and the owner's final aesthetic judgment remain open Windows design work.

## Evidence

The [design system](../design/design-system.md) records the accepted direction and rules for future UI. The renderer now uses shared semantic tokens, icons, icon buttons, message rows, and inline notices. Native Windows owns the outer edge; removing the competing CSS radius and border corrected the doubled corners. Native height fitting also accounts for non-client frame height so short histories do not gain a scrollbar from a two-pixel size mismatch.

Automated checks exercise real foreign-key and ownership constraints, transaction rollback, original-text retention, retry conflicts, persisted receipts, HTTP authentication, replay, draft/outbox reopening, failed draft writes, repeated server outages, and duplicate HTTP/event delivery. The packaged Windows check uses spaces and non-ASCII characters in its isolated data path and verifies that the native libraries load in the standalone server. It also checks draft reload, dismissal, repeated quit requests, desktop relaunch, server crash recovery, and renderer isolation. Screenshots are reviewed as implementation evidence, not owner approval.

The implementation follows Electron's [security guidance](https://www.electronjs.org/docs/latest/tutorial/security) and [context isolation guidance](https://www.electronjs.org/docs/latest/tutorial/context-isolation). The lockfile pins the Electron/React/build dependencies selected during implementation.
