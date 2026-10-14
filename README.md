<div align="center">

<img src="apps/desktop/assets/ada.svg" alt="Ada" width="86" />

# Ada

Your personal AI assistant and second brain. Persistent memory, independent tasks, and evaluated self-improvement.

[Download for Windows](https://github.com/zF4ke/ada/releases/latest) | [Get started](docs/guide/getting-started.md) | [Connect your PCs](docs/devices.md) | [Documentation](docs/README.md)

</div>

## Preview

<img src="docs/images/server-manager.png" alt="Ada Server, with paired devices and automatic knowledge sync" width="1040" />

Previews use example data.

<img src="docs/images/client.png" alt="Ada's desktop client" width="800" />

## What it does

- Keeps original notes and files alongside evidence-backed interpretations and relationships. Reviews feedback and brings useful findings back to you.
- Runs tasks independently, asks questions when needed, and reports progress and results.
- Uses your models and subscriptions, including OpenRouter and Codex.
- Reads attached files and shared screens, uses tools, and builds applications.
- Can change its own implementation through evaluated builds and runtime adoption.
- Syncs knowledge between your Windows PCs over Tailscale. Each server keeps its own copy and catches up when the other comes online.

## Install

1. Download `Ada-Setup-0.6.9.exe` from [Releases](https://github.com/zF4ke/ada/releases/latest).
2. Run Setup. Choose **Client + Server** for an independent installation, **Server** for a host, or **Client** to connect to another PC.
3. Open Ada and connect a model. Open **Ada Server** to manage the server, startup, and paired devices.

Setup includes the runtime, needs no administrator rights, and preserves your data during updates. It detects installed components and lets you update either component separately. The Windows build is unsigned.

To use Ada on both a desktop and a laptop while either can be offline, install both components on each PC. Connect both to Tailscale, create a connection code in **Devices**, and paste it on the other PC. [Setup and sync instructions](docs/devices.md).

Knowledge and attached files sync. Tasks, model credentials, and machine settings stay local. A client-only installation needs its chosen server online.

Replacing a PC? [Move its server home](docs/guide/moving-server.md) to carry task history and source commits too.

## What's new in 0.6.9

The release combines the native compaction fix with Ada's own completed Calendar implementation. Connect Google Calendar in Settings for read-only calendar and event access after Google configuration and sign-in. Installation preserves the adopted source, existing tasks and saved evidence. [Installed checks and remaining setup](docs/guide/validation.md).

## Earlier changes in 0.6.8

Codex manages compaction of its native task thread. Ada keeps optional evidence previews bounded without forcing a handoff at that preview target. Real context pressure and rejected-input recovery still retain their checks. Monitoring 0.6.7 found repeated early handoffs; the regression reproduces that failure and passes with the new policy. [Investigation and scope](docs/research/task-thread-continuity-2026-10-14.md#follow-up-after-installation).

## Earlier changes in 0.6.7

Codex tasks continue in the same native thread, with Ada's actual tool results delivered before the model decides what to do next. Selected skill instructions survive context handoffs. **Open task thread** shows earlier activity, available thinking, tool calls and results in an expandable reader. [Runtime diagnosis and checks](docs/research/task-thread-continuity-2026-10-14.md).

An isolated live task read, wrote and verified a file, then finished in 25.55 seconds across four coordinator frames on one Codex thread. The installed update passed startup and native UI checks. The owner's existing Calendar and notification tasks resumed with their history preserved; their requested implementations remain Ada's work. [Verification and limits](docs/guide/validation.md).

## Earlier changes in 0.6.6

Task context recovery keeps fresh tool results readable. Older history pages preserve their exact recovery cursor, and provider context rejections can trigger a durable handoff. Saved evidence stays intact. [Diagnosis and checks](docs/guide/handoff-2026-10-14.md).

## Earlier changes in 0.6.5

Screenshots use an image token estimate instead of their encoded file size. Ada projects optional history before replying, keeps attached images intact and retries smaller text context after a provider rejection. The context wheel uses the same calculation. [Diagnosis and source comparison](docs/research/image-context-accounting-2026-10-12.md).

## Earlier changes in 0.6.4

Startup reconciles unsettled operations without loading every completed task. Timer reads use the journal's existing clock anchors instead of parsing accumulated working history. Older entries still use the original calculation. [Diagnosis and checks](docs/research/harness-efficiency-pipelines-2026-10-09.md#startup-and-task-clock-follow-up).

## Earlier changes in 0.6.3

- Reference-first memory discovery, indexed evidence traversal and lightweight dispatch checks. A selective 100,000-memory fixture retained its exception and original evidence with under 7 KB of model input. [Measured results and limits](docs/research/harness-efficiency-pipelines-2026-10-09.md).
- Focused working context, useful shell waits and source qualification before packaging. Ada's independently completed task-spacing and timer fixes are integrated.

- Native Codex tool calls, selectable reasoning, clearer provider failures and visible reply progress with Stop.
- Familiar file edits, patches, ripgrep and managed PowerShell sessions. Specialized tools load when requested, while task history stays retrievable through context handoffs.
- Consistent dark surfaces with an aqua accent, centralized provider connections, context usage, dismissed-message access and compact memory inspection.
- Safer startup, graceful shutdown, source-preserving updates and cleanup of abandoned task worktrees.

Automatic memory review examines queued evidence while you are idle and revisits a rotating sample daily. It can retain a useful connection without claiming causation or treating copied notes as independent support. It does not connect every record automatically. [Memory behavior and cadence](docs/guide/memory.md).

The latest live checks include a model-authored repair through Ada's own tools and memory reviews that retained exact evidence. These are measured outcomes, not a guarantee for every model. [Verification and limits](docs/guide/validation.md).

## Develop

Windows x64, Node 24.21.x.

```powershell
npm run install:dependencies
npm run build
npm start
```

```powershell
npm run typecheck
npm test
npm run installer
```

The installer goes to `release/`. Data lives in `%LOCALAPPDATA%\Ada`, outside the checkout. Use `ADA_DATA_DIR` for a separate development instance.

[System map](docs/architecture/system-map.md) | [Design system](docs/design/design-system.md) | [Development guide](docs/guide/development.md) | [Verification](docs/guide/validation.md) | [Issues](https://github.com/zF4ke/ada/issues)
