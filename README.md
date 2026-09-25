# Ada

Ada is a personal assistant and toolkit built around its own TypeScript harness. The dark Windows client, direct OpenRouter access, conversation interpretation, and durable task execution are implemented. Knowledge activation, learning, broader tools, subscription access, and full recovery remain in development. Live model behavior still needs evaluation.

## Run on Windows

Use Node **24.21.0**, Windows x64, and npm. From this directory:

```powershell
npm ci
npm run build
npm start
```

The compact client opens centered with a top input and expands downward for messages. Native acrylic is enabled on Windows 11 22H2 or later unless reduced transparency or high contrast is enabled. Earlier Windows versions use an opaque background. **Enter** saves input; **Shift + Enter** inserts a line break. **Escape**, the close control, and **Ctrl + Shift + Space** hide it. The same shortcut or the tray icon reopens it. If another application owns the shortcut, use the tray.

The tray's **Quit desktop** ends the client. Its separate server keeps running. Inputs show a saved checkmark only after the server commits them; disconnected submissions remain **Waiting to send**. With a model connected, Ada interprets new input into notes, replies, or task changes. A saved checkmark does not claim that a task was performed. The dismiss control hides a saved input locally. History opens dismissed messages without restoring them; each message has an explicit restore action. Neither action deletes the source, resubmits it, or cancels work.

The model picker fetches public OpenRouter metadata when opened. It shows maker logos, endpoint pricing, and sourced intelligence indices. Scores without benchmark/version qualifications appear only in the expanded details. Connect an OpenRouter key in the picker, then deliberately choose **Test selected model** to make an inference request. Paid choices remain explicit; the default free route cannot fall back to paid providers. Embedding configuration is separate and initially disabled. Keys saved through settings use Windows DPAPI and are never returned to the renderer. An existing `OPENROUTER_API_KEY` environment variable is a fallback when no saved key exists.

The development client and its detached server must be updated together. A legacy capture-only server can remain alive after closing the desktop, causing the model endpoint to return 404. The client identifies this mismatch. Automatic server replacement is still pending; reopening the desktop alone does not replace that old process.

Live data is in `%LOCALAPPDATA%/Ada`, outside the repository and OneDrive. The database, local drafts/outbox, and connection descriptor live there. Do not copy the connection descriptor into logs or source control. `ADA_DATA_DIR` is an explicit local data-directory override for tests or isolated runs.

## Build and verify

```powershell
npm run typecheck
npm test
npm run package
npm run test:desktop
npm run test:layout
```

The portable build is `release/Ada/Ada.exe`. Keep its entire folder together. It includes a standalone Node executable, the selected native storage libraries, and a Windows process helper. The helper requires Windows 10+ x64 and .NET Framework 4.8+. Electron never loads the SQLite binding. This is an unsigned development build without an installer or automatic updates.

The packaged desktop check launches the real application with disposable data in a path containing spaces and non-ASCII characters. It checks capture, draft reload, dismissal/restoration, desktop relaunch, server independence, forced server restart, model-picker keyboard behavior, logo loading, and renderer isolation. The layout check reproduces a model error and manually enlarged window. Screenshots go to `tmp/desktop`. These checks do not establish mixed-DPI behavior, final spring motion, power-loss durability, or owner approval of the UI.

## Code map

Read [the design system](docs/design/design-system.md) before adding or changing UI. It explains the accepted visual direction, composition rules, materials, typography, shared components, motion, and review criteria.

- `apps/server`: source capture, atomic receipts, SQLite worker, model transport and admission, encrypted credentials, authenticated loopback HTTP, event replay, and coordinator ownership.
- `apps/desktop`: isolated Electron bridge, durable local drafts/outbox, reconnect controller, and React presentation.
- `packages/protocol`: typed commands, receipts, snapshots, input validation, and event deduplication.
- `tests`: observable continuity and failure cases using the actual SQLite binding and HTTP server.
- `scripts`: deterministic entry-point builds, standalone-runtime packaging, and packaged Windows verification.

Start with [the runtime walkthrough](docs/architecture/implemented-continuity.md) to follow one input through these boundaries. [The implementation specification](https://github.com/zF4ke/ada/issues/17) and its dependent tickets describe the complete intended Ada. [The architecture index](docs/architecture/README.md) links the broader design and PDF.

[Model-access implementation](docs/architecture/implemented-model-access.md) explains the implemented request path, accounting, configuration, and remaining verification.

[Task execution](docs/architecture/implemented-work.md) follows a task through model proposals, admission, file/process operations, verification, stop, and event delivery. It states the current recovery and knowledge-integration limits.

[Conversation handling](docs/architecture/implemented-conversation.md) follows receipt, interpretation, task routing, corrections, and replies, including the remaining evaluation gaps.
