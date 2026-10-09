# Start using Ada

[Guide index](../README.md) | [System map](../architecture/system-map.md)

Ada runs on Windows x64. The client is the conversation interface; a separate server owns tasks, models, and storage. Ada Server is its management window. Closing either window does not stop server work.

## Install and connect

Download `Ada-Setup-0.6.4.exe` from [Releases](https://github.com/zF4ke/ada/releases/latest). Choose Client + Server for independent use, Server for a host, or Client to connect to a host over Tailscale. Setup includes Node and the native helpers. Updates detect installed components and preserve data.

For a desktop and laptop that can each work offline, install both components on each PC. Pair their servers through Devices. [Devices and sync](../devices.md) covers the connection code, periodic sync, startup, and conflict review.

## Build and open

Use Node 24.21.0 and npm. From the repository:

```powershell
npm run install:dependencies
npm run build
npm start
```

To create a portable build without overwriting another installed copy:

```powershell
$env:ADA_PACKAGE_DIR = 'release/Ada-verification'
npm run package
```

Open `release/Ada-verification/Ada.exe`. Keep the whole folder together. It contains Node, Electron, native storage, Windows helpers and the application. This is an unsigned development build, not an installer. The native helpers require Windows x64 and .NET Framework 4.8 or later. Acrylic uses Windows 11 22H2 or later; other supported configurations use an opaque material.

The packaged build supports Windows x64. Linux and mobile clients are not implemented. Server execution on other operating systems has not been packaged or verified.

[Server setup and endpoints](server-setup.md) covers installation roles, updates, standalone commands, and local endpoint discovery. Remote clients connect through Devices and Tailscale.

## Connect a model

Open the model selector beneath the message input. Choose an available route, connect its account, then use **Test selected model**. Account discovery, catalog metadata and successful inference are separate checks.

- **OpenRouter:** enter your API key. Free models uses OpenRouter's compatible free-model pool with verified zero prices and no paid fallback. Paid models are deliberate choices. The picker shows the pool's varying intelligence and context capacity as unknown.
- **Codex:** sign in through Codex, then check the connection in Ada. Choose GPT-6.1-Sol, GPT-6-Astra or GPT-6-Luna. Ada discovers exact model availability through the app-server and preserves your selection for dispatch. Use Test selected model to check access on your account.
- **OpenCode:** the genuine CLI provides the tested free Muse Spark route. Ada mediates its proposed actions and blocks the CLI's built-in effects. Direct Zen API access still rejects Ada with a client eligibility error. See [model access and its experimental boundary](models.md).

A saved input remains on this PC if the server connection drops. Ada keeps reconnecting and sends queued input with its original identity. Connection retries use backoff, with a one-minute ceiling on Ada's own delay; provider rate-limit guidance can require longer. Missing or invalid tool output receives prompt native correction feedback and a separate consecutive-repair limit. Each model call is recorded separately and may use more tokens or incur another charge. Authentication, quota, and model access errors still need you to fix the route.

All provider keys and connection status are in the model selector's Settings tab, regardless of the selected model. Save supported reasoning choices per route. Ada preserves those choices and does not impose an automatic low-effort setting or an extra cloud output ceiling. Local models stay unloaded until you load them manually.

## Find your way around

The detached left rail opens Conversation, Tasks, Apps, Memory, Costs, Devices, and Recovery. Arrow keys, Home and End move through rail controls. Escape returns focus to the main window. The composer remains available when changing views.

| Control | Result |
| --- | --- |
| Enter | Submit the current input |
| Shift + Enter | Add a line break |
| Escape or the close control | Hide the launcher |
| Ctrl + Shift + Space | Show or hide Ada, if the shortcut is available |
| Tray icon / Open Ada | Show Ada even if another app owns the shortcut |
| Tray / Quit desktop | End the desktop client; the server can continue |

The window opens above the screen center, expands with content up to its bound, and scrolls beyond that. Manual resizing takes priority until content or the active panel changes. Reduced motion disables spring travel. A dismissed launcher is different from a stopped task.

The context indicator sits beside Send. During interpretation, Stop cancels the active reply while preserving its saved input. The progress row can expand provider-supplied thinking when available. Use the history control to view dismissed messages and restore them without rerunning interpretation.

## Where your data lives

Default storage is `%LOCALAPPDATA%/Ada`, outside the repository and OneDrive. It includes `ada.sqlite`, managed assets, task workspaces, checkpoints, model credentials and desktop state. `ADA_DATA_DIR` selects an isolated directory for tests or a separate installation.

API keys saved through Ada use Windows DPAPI. Do not copy connection descriptors or credential files into Git. The descriptor contains the token for the local authenticated server. The renderer does not receive it.

If Ada reports an incompatible server, update its Server component through Setup. Do not delete the database or start competing coordinators. The client and server can update independently, but must use compatible protocols.
