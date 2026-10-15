<div align="center">

<img src="apps/desktop/assets/ada.svg" alt="Ada" width="76" />

# Ada

Memory, independent tasks and tools for your Windows PC.

[Download for Windows](https://github.com/zF4ke/ada/releases/latest) | [Get started](docs/guide/getting-started.md) | [Documentation](docs/README.md) | [PDF manual](output/pdf/ada-manual.pdf)

</div>

<p align="center"><img src="docs/images/client.png" alt="Ada conversation with a completed task and an inline image attachment" width="800" /></p>

Previews use example data in the current desktop interface.

## Start using it

1. Download the installer from [Releases](https://github.com/zF4ke/ada/releases/latest).
2. Choose **Client + Server** for this PC.
3. Open **Settings > Connections**, connect a provider and choose a model.

Setup needs no administrator rights and preserves retained data during updates. The Windows build is unsigned. [Full setup guide](docs/guide/getting-started.md).

## What you can do

- **Talk and save notes.** Keep original messages, search dismissed history and restore useful exchanges.
- **Ask for work.** Follow compact tool activity with visible commands, open full results, stop execution and read delivered Markdown in chat.
- **Bring earlier work along.** Search T3 Code and Codex history, then import the conversations that matter.
- **Use real tools.** Work with files, browser sessions, desktop applications and generated documents.
- **Share visual history.** Collect changed frames while you work, scrub the timeline and ask about what happened. Frame allowance grows with session time.
- **Explore answers.** Adjust native calculators, charts and comparisons directly in a reply.
- **Connect more tools.** Enable MCP servers, keep JavaScript state during a task, and open independent projects from Apps.
- **Work with images and audio.** Configure a media API account for image creation, editing, transcription and generated speech.
- **Choose your models.** Use supported subscriptions, API routes or a model you loaded locally.
- **Make it fit.** Configure keyboard shortcuts, choose whether Ada opens expanded, and adjust sound, notifications and auto-hide.
- **Improve Ada.** Evaluate source changes and verify the adopted runtime.

Skills and specialized tools load when needed. Long tasks retain recoverable context instead of appending everything to every call.

<p align="center"><img src="docs/images/task-thread.png" alt="Expanded Ada task thread showing reasoning and tool progress" width="800" /></p>

[Feature guide](docs/guide/features.md) | [Visual system map](docs/architecture/system-map.md) | [Quality standard](docs/quality.md)

## Use more than one PC

An independent server keeps its own knowledge and tasks. A client connects to another server. Pair PCs over Tailscale to sync knowledge and managed files; tasks and credentials stay on their host.

[Devices and sync](docs/devices.md) | [Move a server to a new PC](docs/guide/moving-server.md)

## Build or contribute

Start with [Development](docs/guide/development.md), [AGENTS.md](AGENTS.md) and the [versioning rules](docs/versioning.md). Use [Issues](https://github.com/zF4ke/ada/issues) for defects and work specifications.

The [manual sources](docs/manual) build the [PDF manual](output/pdf/ada-manual.pdf) with [scripts/build-manual.py](scripts/build-manual.py).

Current verification and limits are in the [verification guide](docs/guide/validation.md). Version history belongs in [Releases](https://github.com/zF4ke/ada/releases).
