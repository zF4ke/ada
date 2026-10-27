<div align="center">

<img src="apps/desktop/assets/ada.svg" alt="Ada" width="76" />

# Ada

Your personal assistant. Ask Ada to remember what matters, work on your projects, and build plugins or modify itself to fit how you work.

[Download for Windows](https://github.com/zF4ke/ada/releases/latest) | [Get started](docs/guide/getting-started.md) | [Documentation](docs/README.md) | [PDF manual](output/pdf/ada-manual.pdf)

</div>

<p align="center"><img src="docs/images/client.png" alt="Ada floating over a forest desktop, with an interactive trip budget in the conversation" width="1040" /></p>

The current desktop interface with example data. Controls inside a reply recalculate without another model call.

## Start using it

1. Download the installer from [Releases](https://github.com/zF4ke/ada/releases/latest).
2. Choose **Client + Server** for this PC.
3. Open **Settings > AI providers**, connect a provider and choose a model.

Current builds run on Windows. Setup needs no administrator rights and preserves retained data during updates. The installer is unsigned. [Full setup guide](docs/guide/getting-started.md).

Ada and plugin updates appear quietly in **Recovery**. Review and apply them there when ready. [Update guide](docs/guide/recovery.md#check-for-updates).

## What you can do

- <img src="docs/images/feature-icons/source.svg" width="20" height="20" alt="" align="absmiddle" /> **Make Ada yours.** Ask Ada to change its own interface or behavior through checked source changes. [Personal source](docs/guide/personal-source.md).

- <img src="docs/images/feature-icons/plugins.svg" width="20" height="20" alt="" align="absmiddle" /> **Ask Ada to build plugins.** Add your own tools, account connections, views and themes. [Browse packages](https://github.com/zF4ke/ada-plugins) or [build your own](docs/guide/plugins-development.md).

- <img src="docs/images/feature-icons/memory.svg" width="20" height="20" alt="" align="absmiddle" /> **Remember and connect.** Keep original notes, recall their sources and let dreaming revisit useful connections and corrections. [Memory and dreaming](docs/guide/memory.md).

- <img src="docs/images/feature-icons/tasks.svg" width="20" height="20" alt="" align="absmiddle" /> **Work on several things.** Let independent tasks continue while you talk. Inspect their progress, steer them and stop them from chat. [Tasks](docs/guide/work.md).

- <img src="docs/images/feature-icons/calendar.svg" width="20" height="20" alt="" align="absmiddle" /> **Remember at the right time.** Set reminders that notify you and stay in Messages until dismissed. [Reminders and schedules](docs/guide/schedules.md).

- <img src="docs/images/feature-icons/computer.svg" width="20" height="20" alt="" align="absmiddle" /> **Use your apps.** Ask Ada to inspect and operate an app. Background support varies; necessary foreground steps can briefly use your input. [Computer use and background workspaces](docs/guide/background-workspace.md).

- <img src="docs/images/feature-icons/screen.svg" width="20" height="20" alt="" align="absmiddle" /> **Talk about your screen.** Share a window or display and ask about what you see. Sharing alone makes no model calls and captures no audio. [Screen sharing](docs/guide/capabilities.md#screensharing-versus-computer-use).

- <img src="docs/images/feature-icons/interactive.svg" width="20" height="20" alt="" align="absmiddle" /> **Explore an answer.** Adjust calculators, charts and comparisons directly in a reply. [Interactive replies](docs/guide/interactive-replies.md).

- <img src="docs/images/feature-icons/files.svg" width="20" height="20" alt="" align="absmiddle" /> **Create and check files.** Work with code, documents, PDFs, spreadsheets and presentations using the required installed runtimes. [Files and tools](docs/guide/capabilities.md).

- <img src="docs/images/feature-icons/browser.svg" width="20" height="20" alt="" align="absmiddle" /> **Work in a browser.** Research pages, fill forms and transfer files in an isolated session. Open it yourself when a sign-in needs you. [Browser tools](docs/guide/capabilities.md).

- <img src="docs/images/feature-icons/discord.svg" width="20" height="20" alt="" align="absmiddle" /> **Bring Discord into the conversation.** Read available messages and retain selected conversations with their sources. [Connection and account-policy limits](docs/guide/discord.md).

- <img src="docs/images/feature-icons/calendar.svg" width="20" height="20" alt="" align="absmiddle" /> **Plan with Google.** Find Calendar events and Tasks. Grant write access to schedule events and manage to-dos when you ask. [Calendar and Tasks](docs/guide/connected-tools.md#schedule-events-and-to-dos).

- <img src="docs/images/feature-icons/media.svg" width="20" height="20" alt="" align="absmiddle" /> **Work with images and audio.** Connect a media API for image creation, editing, transcription and generated speech. [Images and voice](docs/guide/media.md).

- <img src="docs/images/feature-icons/history.svg" width="20" height="20" alt="" align="absmiddle" /> **Bring earlier work along.** Search T3 Code and Codex history, then import the conversations that matter. [Find and import history](docs/guide/discovery.md).

- <img src="docs/images/feature-icons/models.svg" width="20" height="20" alt="" align="absmiddle" /> **Choose your models.** Use supported subscriptions, add any supported OpenRouter model by search or ID, or use a model you loaded locally. [Models and reasoning](docs/guide/models.md).

- <img src="docs/images/feature-icons/devices.svg" width="20" height="20" alt="" align="absmiddle" /> **Use more than one PC.** Connect to a server or sync knowledge between independent servers. Tasks and credentials stay on their host. [Devices and sync](docs/devices.md).

- <img src="docs/images/feature-icons/settings.svg" width="20" height="20" alt="" align="absmiddle" /> **Make it fit.** Choose themes, window size, interface scale, shortcuts, sounds, notifications and auto-hide. [Settings](docs/guide/display.md).

Skills and specialized tools load when needed. Long tasks retain recoverable context instead of appending everything to every call.

[How Ada works](docs/guide/how-ada-works.md) explains saved versus processed messages, dreaming, context selection, server work, model costs and the boundaries of sync and recovery.

<p align="center"><img src="docs/images/task-thread.png" alt="Ada task progress in a floating window over the desktop" width="1040" /></p>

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
