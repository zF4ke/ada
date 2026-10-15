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

1. Download the Windows installer from [Releases](https://github.com/zF4ke/ada/releases/latest).
2. Run Setup. Choose **Client + Server** for an independent installation, **Server** for a host, or **Client** to connect to another PC.
3. Open Ada and connect a model. Open **Ada Server** to manage the server, startup, and paired devices.

Setup includes the runtime, needs no administrator rights, and preserves your data during updates. It detects installed components and lets you update either component separately. The Windows build is unsigned.

To use Ada on both a desktop and a laptop while either can be offline, install both components on each PC. Connect both to Tailscale, create a connection code in **Devices**, and paste it on the other PC. [Setup and sync instructions](docs/devices.md).

Knowledge and attached files sync. Tasks, model credentials, and machine settings stay local. A client-only installation needs its chosen server online.

Replacing a PC? [Move its server home](docs/guide/moving-server.md) to carry task history and source commits too.

## Recent features

- Read-only Google Calendar access from Settings after Google configuration and sign-in.
- Native Codex task continuity, selectable reasoning and compaction that preserves working context.
- Full task threads with thinking, tool calls, results and an expandable reading window.
- Direct conversation diagnostics, recoverable tool errors and follow-through that can inspect evidence or continue unfinished work.
- Recent T3 Code and Codex conversation imports, with speaker attribution and incremental updates.
- Reply progress with Stop, a context usage wheel and access to dismissed messages.
- Reply, task and question alerts, volume and mute controls, and a taskbar unread count.
- File edits, patches, ripgrep and persistent PowerShell sessions, with specialized tools available when needed.
- Indexed memory retrieval and automatic reviews that revisit older evidence and retain supported relationships.
- Shared provider connections, consistent dark surfaces with an aqua accent, and source-preserving updates.

[Full feature guide](docs/guide/features.md) | [Release notes](https://github.com/zF4ke/ada/releases) | [Verification](docs/guide/validation.md)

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
