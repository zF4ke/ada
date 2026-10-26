<div align="center">

<img src="apps/desktop/assets/ada.svg" alt="Ada" width="76" />

# Ada

A Windows assistant that remembers your notes, sees what you share and works with files, browsers and desktop apps.

[Download for Windows](https://github.com/zF4ke/ada/releases/latest) | [Get started](docs/guide/getting-started.md) | [Documentation](docs/README.md) | [PDF manual](output/pdf/ada-manual.pdf)

</div>

<p align="center"><img src="docs/images/client.png" alt="Ada conversation with a completed task and an inline image attachment" width="800" /></p>

Previews use example data in the current desktop interface.

This branch documents the experimental 0.16.11 interface. The [stable download](https://github.com/zF4ke/ada/releases/latest) remains separate from [experimental releases](https://github.com/zF4ke/ada/releases).

## Start using it

1. Download the installer from [Releases](https://github.com/zF4ke/ada/releases/latest).
2. Choose **Client + Server** for this PC.
3. Open **Settings > AI providers**, connect a provider and choose a model.

Setup needs no administrator rights and preserves retained data during updates. The Windows build is unsigned. [Full setup guide](docs/guide/getting-started.md).

Ada and plugin updates appear quietly in **Recovery**. Review and apply them there when ready. [Update guide](docs/guide/recovery.md#check-for-updates).

## What you can do

- **Talk and save notes.** Keep original messages, search dismissed history and restore useful exchanges.
- **Connect what you remember.** Dreaming reviews changed evidence and periodically revisits older notes, retaining warranted connections, corrections and uncertainty. [How notes are selected, timing and controls](docs/guide/memory.md#dreaming-revisits-evidence).
- **Run independent tasks.** Keep talking while work continues, inspect commands and full results, and stop a task from chat.
- **Bring earlier work along.** Search T3 Code and Codex history, then import the conversations that matter.
- **Read Discord notes.** Connect read-only access to active DMs, guilds, channels and relationships, then retain selected messages as memories. [Setup and account-policy limits](docs/guide/discord.md).
- **Plan with Google.** Find Calendar events and Tasks, then grant write access to schedule events, manage to-dos and mark tasks complete when you ask. [Connection and permissions](docs/guide/connected-tools.md#schedule-events-and-to-dos).
- **Share your screen.** Choose **Share screen or window** beside the composer, then ask about what you see. Review earlier frames in the sharing timeline. Sharing alone makes no model calls and captures no audio. [Screen-sharing guide](docs/guide/capabilities.md#screensharing-versus-computer-use).
- **Use Windows apps.** Ask Ada to find a window, inspect it and carry out actions such as clicking, typing or using shortcuts. Visible activity feedback and **Stop** keep control clear. [Computer-use guide](docs/guide/capabilities.md#screensharing-versus-computer-use).
- **Keep using your PC.** Ada can use isolated browser sessions, native background workspaces and an existing application's background controls. When an operation needs foreground input, it can try a brief interaction in the same app and attempt to return focus before its next model call. Native support varies by application and operation. No VM is bundled. [Supported operations and limits](docs/guide/background-workspace.md).
- **Work in a browser.** Navigate pages, fill forms and transfer files in an isolated session. Open that browser yourself when a sign-in needs you.
- **Create and check files.** Read, edit and search files, run commands and tests, and produce documents, PDFs, spreadsheets and presentations with the required runtime installed.
- **Explore answers.** Adjust native calculators, charts and comparisons directly in a reply.
- **Connect more tools.** Enable MCP servers, keep JavaScript state during a task, and open independent projects from Apps.
- **Work with images and audio.** Configure a media API account for image creation, editing, transcription and generated speech.
- **Choose your models.** Use supported subscriptions, add an OpenRouter model by search or ID, or use a model you loaded locally. [Models and reasoning](docs/guide/models.md).
- **Make it fit.** Configure keyboard shortcuts, choose whether Ada opens expanded, and adjust sound, notifications and auto-hide.
- **Extend Ada.** Install and toggle plugins for tools, account connections, views and themes. [Find a package](https://github.com/zF4ke/ada-plugins) or read [Plugins and safe updates](docs/guide/plugins.md).
- **Improve Ada.** Keep evaluated source changes as retained patch packages, including changes beyond the plugin APIs, and verify the adopted runtime.

Skills and specialized tools load when needed. Long tasks retain recoverable context instead of appending everything to every call.

[How Ada works](docs/guide/how-ada-works.md) explains saved versus processed messages, dreaming, context selection, server work, model costs and the boundaries of sync and recovery.

<p align="center"><img src="docs/images/task-thread.png" alt="Expanded Ada task thread showing reasoning and tool progress" width="800" /></p>

[Feature guide](docs/guide/features.md) | [Visual system map](docs/architecture/system-map.md) | [Quality standard](docs/quality.md)

## Protect your data

Open **Settings > Memory > Data protection** and set a master password to encrypt retained memory, task history, managed attachments, drafts, plugin state and covered local recovery copies. Windows protects the local key and unlocks it automatically for everyday use. The master password provides recovery if Windows can no longer unlock that key.

Encryption is optional and starts when you enable it. Workspaces, development source and generated tool files are outside its scope. Unrestricted programs running as your Windows account can access unlocked data. [Setup, scope and recovery](docs/guide/data-protection.md).

## Use more than one PC

An independent server keeps its own knowledge and tasks. A client connects to another server. Pair PCs over Tailscale to sync knowledge and managed files; tasks and credentials stay on their host.

Encrypted sync keeps a separate local key on each server. Update both PCs before using it. To replace a PC, export the complete home and unlock its encrypted transfer on the new PC with your master password.

[Devices and sync](docs/devices.md) | [Move a server to a new PC](docs/guide/moving-server.md)

## Build or contribute

Keep customizations as plugins and retained source patches. Setup can prepare and test a compatible update without a model call, then open its checked installer for review. Conflicting changes can use a separate **Repair with Ada** workspace. Local Git, a fork URL and GitHub CLI remain available through **Source and updates**. [Plugins](docs/guide/plugins.md) | [Personal source and updates](docs/guide/personal-source.md).

Start with [Development](docs/guide/development.md), [AGENTS.md](AGENTS.md) and the [versioning rules](docs/versioning.md). Use [Issues](https://github.com/zF4ke/ada/issues) for defects and work specifications.

The [manual sources](docs/manual) build the [PDF manual](output/pdf/ada-manual.pdf) with [scripts/build-manual.py](scripts/build-manual.py).

Current verification and limits are in the [verification guide](docs/guide/validation.md). Version history belongs in [Releases](https://github.com/zF4ke/ada/releases).
