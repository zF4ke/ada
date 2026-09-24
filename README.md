# Ada

Ada is a personal assistant and toolkit built around its own TypeScript harness. The first implemented path saves conversation input through a dark Windows desktop client to a separate local server. Model replies, knowledge interpretation, task execution, and the final animated interface are subsequent implementation work.

## Run on Windows

Use Node **24.21.0**, Windows x64, and npm. From this directory:

```powershell
npm ci
npm run build
npm start
```

The compact client opens centered with a top input and expands downward for messages. Native acrylic is enabled on Windows 11 22H2 or later unless reduced transparency or high contrast is enabled. Earlier Windows versions use an opaque background. **Enter** saves input; **Shift + Enter** inserts a line break. **Escape**, the close control, and **Ctrl + Shift + Space** hide it. The same shortcut or the tray icon reopens it. If another application owns the shortcut, use the tray.

The tray's **Quit desktop** ends the client. Its separate server keeps running. Inputs show a saved checkmark only after the server commits them; disconnected submissions remain **Waiting to send**. Saved input is awaiting interpretation, not a claim that a task was performed. This build does not contact model providers.

Live data is in `%LOCALAPPDATA%/Ada`, outside the repository and OneDrive. The database, local drafts/outbox, and connection descriptor live there. Do not copy the connection descriptor into logs or source control. `ADA_DATA_DIR` is an explicit local data-directory override for tests or isolated runs.

## Build and verify

```powershell
npm run typecheck
npm test
npm run package
npm run test:desktop
```

The portable build is `release/Ada/Ada.exe`. Keep its entire folder together. It includes a standalone Node executable and the selected native storage libraries; Electron never loads the SQLite binding. It is a local unsigned development build, not an installer or an auto-updating distribution.

The packaged desktop check launches the real application with disposable data in a path containing spaces and non-ASCII characters. It checks capture, draft reload, hide/reopen, desktop relaunch, server independence, forced server restart, and renderer isolation. Screenshots go to `tmp/desktop`. It does not establish mixed-DPI behavior, final spring motion, power-loss durability, or owner approval of the UI.

## Code map

Read [the design system](docs/design/design-system.md) before adding or changing UI. It explains the accepted visual direction, composition rules, materials, typography, shared components, motion, and review criteria.

- `apps/server`: source capture, atomic receipts, SQLite worker, authenticated loopback HTTP, event replay, and coordinator ownership.
- `apps/desktop`: isolated Electron bridge, durable local drafts/outbox, reconnect controller, and React presentation.
- `packages/protocol`: typed commands, receipts, snapshots, input validation, and event deduplication.
- `tests`: observable continuity and failure cases using the actual SQLite binding and HTTP server.
- `scripts`: deterministic entry-point builds, standalone-runtime packaging, and packaged Windows verification.

Start with [the runtime walkthrough](docs/architecture/implemented-continuity.md) to follow one input through these boundaries. [The implementation specification](https://github.com/zF4ke/ada/issues/17) and its dependent tickets describe the complete intended Ada. [The architecture index](docs/architecture/README.md) links the broader design and PDF.
