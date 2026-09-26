# Ada

Ada is a personal assistant with its own TypeScript runtime and a Windows desktop client. It keeps notes and connected knowledge, coordinates independent tasks, uses models and tools, and can build programs for its owner.

The local implementation includes memory retrieval and learning, child tasks, browser and computer tools, toolkit programs, checkpoints, and evaluated self-change. It remains a development build. See the [verification report](docs/guide/validation.md) for provider access and Windows acceptance limits.

## Start

Use Windows x64 and Node **24.21.x**:

```powershell
npm ci
npm run build
npm start
```

[Getting started](docs/guide/getting-started.md) covers packaging, model connection, keyboard controls, local data and troubleshooting. The desktop and server have separate lifetimes. Closing the window does not stop work.

## Install the packaged app

```powershell
npm run installer
```

This builds the unsigned per-user installer at `release/Ada-Setup-<version>.exe`. Run it on any Windows x64 PC: it installs under `%LOCALAPPDATA%\Ada\app` (no admin rights), adds Start Menu and desktop shortcuts, and never touches owner data in `%LOCALAPPDATA%\Ada`. The client starts (or joins) its own local server automatically. For details see [Install on another Windows PC](docs/guide/server-setup.md#install-on-another-windows-pc).

## User guide

[Open the complete reading document as a designed PDF](output/pdf/ada-manual.pdf). It connects the system walkthrough, diagrams, feature guides and component internals in one searchable offline manual. The Markdown chapters below also work directly on GitHub.

| What you want to do | Read |
| --- | --- |
| Find every capability, its purpose, trigger and result | [Feature directory](docs/guide/features.md) |
| Install on another Windows PC, run the server or inspect its local endpoint | [Server setup and endpoints](docs/guide/server-setup.md) |
| Send messages, dump notes, dismiss history or correct Ada | [Conversation and notes](docs/guide/conversation.md) |
| Understand what Ada remembers, imports, retrieves or deletes | [Memory and learning](docs/guide/memory.md) |
| Start several tasks, delegate, pause, stop or inspect results | [Tasks and coordination](docs/guide/work.md) |
| Select models, connect subscriptions and understand spending | [Models and costs](docs/guide/models.md) |
| Use files, websites, screen sharing, native input and personal apps | [Tools and programs](docs/guide/capabilities.md) |
| Make checkpoints, restore state or let Ada change its implementation | [Recovery and self-change](docs/guide/recovery.md) |
| Read or modify the code, prompts and UI | [Development guide](docs/guide/development.md) |
| Move development to another Windows PC or start a new Codex thread | [Desktop handoff](docs/guide/desktop-handoff.md) |
| See what was tested and what remains unresolved | [Verification and limits](docs/guide/validation.md) |
| Inspect every task tool and its exact arguments | [Structured tool reference](docs/guide/tool-reference.md) |

The guides explain purpose, triggers, behavior and limits. Natural-language examples express intent; they are not hidden slash commands or promises that every model interprets every message correctly.

## Understand the system

[Read the diagram guide](docs/architecture/system-map.md), [download the editable draw.io document](docs/architecture/drawio/ada-system.drawio), or see the canvases printed in the [PDF manual](output/pdf/ada-manual.pdf). On GitHub, use the guide's full-size SVG and PNG links.

![Ada system overview](docs/architecture/drawio/01-system-topology.svg)

The overview and 12 detailed canvases show process ownership, inputs, data relationships, actions, pipelines and recovery. The [component reference](docs/architecture/components.md) explains how each part works and links its code. The [class inventory](docs/architecture/class-inventory.md), [architecture records](docs/architecture/README.md), [domain vocabulary](CONTEXT.md) and [design system](docs/design/design-system.md) support deeper reading.

## Verify and package

```powershell
npm run typecheck
npm test
npm run package
npm run test:desktop
npm run test:layout
```

The installed application is `release/Ada/Ada.exe` (or `%LOCALAPPDATA%\Ada\app\Ada.exe` after running the Setup). Keep the entire application folder together. It is unsigned. Tests use disposable data; live provider evaluations make real requests and may consume quota or money. See the [development guide](docs/guide/development.md).

Current evidence includes runtime tests, live conversation and learning scenarios, Astra/Sol/Luna subscription requests, a free Muse Spark CLI request, packaged engine upgrade/reversal, and accessibility checks across native UI states. These do not certify every display, assistive technology or provider account. The OpenCode CLI route is experimental because its built-in tools run outside Ada's admission boundary.

[GitHub Issues](https://github.com/zF4ke/ada/issues) tracks acceptance. Linux/mobile clients, remote-machine rollout, encrypted cloud storage and continuous autonomous dreaming are deferred. The current scope is local Windows use.
