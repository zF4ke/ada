<div align="center">

<img src="apps/desktop/assets/ada.svg" alt="Ada" width="76" />

# Ada

A Windows assistant that remembers your notes, sees what you share and works with files, browsers and desktop apps.

[Download for Windows](https://github.com/zF4ke/ada/releases/latest) | [Get started](docs/guide/getting-started.md) | [Documentation](docs/README.md) | [PDF manual](output/pdf/ada-manual.pdf)

</div>

<p align="center"><img src="docs/images/client.png" alt="Ada conversation with a completed task and an inline image attachment" width="800" /></p>

Previews use example data in the current desktop interface.

## Start using it

1. Download the installer from [Releases](https://github.com/zF4ke/ada/releases/latest).
2. Choose **Client + Server** for this PC.
3. Open **Settings > Connections**, connect a provider and choose a model.

Setup needs no administrator rights and preserves retained data during updates. The Windows build is unsigned. [Full setup guide](docs/guide/getting-started.md).

## Show Ada your screen

Choose **Share screen or window** beside the composer, select what to share, then send a message. Ada can use the current screen and earlier captured frames to answer questions about what you were doing.

> What changed between these two screens, and why is this setting failing?

The compact sharing window keeps a visual timeline you can scrub and a **Stop sharing** button. Frames collect locally while sharing is active; sending a message supplies selected frames to the model. Sharing alone makes no model calls and captures no audio.

## Ask Ada to use your computer

Ask for an action in a Windows application. Ada can find installed apps and windows, inspect a fresh screenshot and available controls, launch applications, click, type, scroll, use shortcuts and drag. Tool activity and results appear in the task thread, and **Stop** ends its ongoing work.

An aqua screen border stays visible between computer-use actions. A labeled Ada pointer marks an action's target. **Waiting** quiets the border; Stop, Pause or completion clears the feedback.

> Open the player and play this file, then check that playback started.

Sharing your screen supplies context. Computer control takes actions for work you requested. Windows can refuse focus, input or capture; Ada reports the failure instead of treating an attempted action as a completed result. Live foreground control still needs further qualification.

[Screen sharing and computer-use guide](docs/guide/capabilities.md#screensharing-versus-computer-use) | [Verification limits](docs/guide/validation.md)

## Let Ada work while you use the PC

Ask for an isolated browser session or an experimental **native background workspace**. The native workspace runs on a private Windows desktop, with its own application windows and task-owned processes. It does not switch your desktop or move your pointer. No VM is bundled.

The native prototype has checked click and text operations in disposable Win32, Chromium and Electron applications. Chrome and Edge use fresh profiles. Modifier chords, real hover and general dragging remain unsupported, and native Discord's launch isolation is unqualified. Use Discord's browser version when appropriate; a browser fixture does not establish account-workflow support. [Supported operations and limits](docs/guide/background-workspace.md).

## What you can do

- **Talk and save notes.** Keep original messages, search dismissed history and restore useful exchanges.
- **Run independent tasks.** Keep talking while work continues, inspect commands and full results, and stop a task from chat.
- **Bring earlier work along.** Search T3 Code and Codex history, then import the conversations that matter.
- **Read Discord notes.** Connect read-only access to active DMs, guilds, channels and relationships, then retain selected messages as memories. [Setup and account-policy limits](docs/guide/discord.md).
- **Work in a browser.** Navigate pages, fill forms and transfer files in an isolated session. Open that browser yourself when a sign-in needs you.
- **Create and check files.** Read, edit and search files, run commands and tests, and produce documents, PDFs, spreadsheets and presentations with the required runtime installed.
- **Explore answers.** Adjust native calculators, charts and comparisons directly in a reply.
- **Connect more tools.** Enable MCP servers, keep JavaScript state during a task, and open independent projects from Apps.
- **Work with images and audio.** Configure a media API account for image creation, editing, transcription and generated speech.
- **Choose your models.** Use supported subscriptions, API routes or a model you loaded locally.
- **Make it fit.** Configure keyboard shortcuts, choose whether Ada opens expanded, and adjust sound, notifications and auto-hide.
- **Improve Ada.** Evaluate source changes and verify the adopted runtime.

Skills and specialized tools load when needed. Long tasks retain recoverable context instead of appending everything to every call.

<p align="center"><img src="docs/images/task-thread.png" alt="Expanded Ada task thread showing reasoning and tool progress" width="800" /></p>

[Feature guide](docs/guide/features.md) | [Visual system map](docs/architecture/system-map.md) | [Quality standard](docs/quality.md)

## Protect your data

Open **Settings > General > Data protection** and set a master password to encrypt retained memory, task history, managed attachments, drafts and covered local recovery copies. Windows protects the local key and unlocks it automatically for everyday use. The master password provides recovery if Windows can no longer unlock that key.

Encryption is optional and starts when you enable it. Workspaces, development source and generated tool files are outside its scope. Unrestricted programs running as your Windows account can access unlocked data. [Setup, scope and recovery](docs/guide/data-protection.md).

## Use more than one PC

An independent server keeps its own knowledge and tasks. A client connects to another server. Pair PCs over Tailscale to sync knowledge and managed files; tasks and credentials stay on their host.

Encrypted sync keeps a separate local key on each server. Update both PCs before using it. To replace a PC, export the complete home and unlock its encrypted transfer on the new PC with your master password.

[Devices and sync](docs/devices.md) | [Move a server to a new PC](docs/guide/moving-server.md)

## Build or contribute

Keep your customizations in local Git, link a fork URL, or use your GitHub CLI sign-in through **Source and updates** in Setup and **Settings > General > Manage source and updates**. Setup detects existing source and opens update conflicts in a separate review window. Ada can prepare a tested merge there even without an installed server. You can also choose the installer's version while retaining the previous release and source. [Personal source and updates](docs/guide/personal-source.md).

Start with [Development](docs/guide/development.md), [AGENTS.md](AGENTS.md) and the [versioning rules](docs/versioning.md). Use [Issues](https://github.com/zF4ke/ada/issues) for defects and work specifications.

The [manual sources](docs/manual) build the [PDF manual](output/pdf/ada-manual.pdf) with [scripts/build-manual.py](scripts/build-manual.py).

Current verification and limits are in the [verification guide](docs/guide/validation.md). Version history belongs in [Releases](https://github.com/zF4ke/ada/releases).
