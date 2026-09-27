# Start using Ada

[Guide index](../../README.md) · [System map](../architecture/system-map.md)

Ada runs locally on Windows x64. The Electron window is the interface; a separate Node process owns conversation, tasks and storage. Closing the window does not stop work.

## Build and open

Use Node 24.21.0 and npm. From the repository:

```powershell
npm ci
npm run build
npm start
```

To create a portable build without overwriting another installed copy:

```powershell
$env:ADA_PACKAGE_DIR = 'release/Ada-verification'
npm run package
```

Open `release/Ada-verification/Ada.exe`. Keep the whole folder together. It contains Node, Electron, native storage, Windows helpers and the application. This is an unsigned development build, not an installer. The native helpers require Windows x64 and .NET Framework 4.8 or later. Acrylic uses Windows 11 22H2 or later; other supported configurations use an opaque material.

The repository build targets the owner's Windows environment. Linux, mobile, cloud hosting and remote-machine rollout are not delivered here.

[Server setup and endpoints](server-setup.md) covers another Windows installation, standalone server commands, data directories and local endpoint discovery. A desktop-to-remote-server setting is not implemented.

## Connect a model

Open the model selector beneath the message input. Choose an available route, connect its account, then use **Test selected model**. Account discovery, catalog metadata and successful inference are separate checks.

- **OpenRouter:** enter your API key. The initial model is a specifically enabled free model, not a random free router. Paid models are deliberate choices. No paid fallback is enabled when the free route fails.
- **Codex:** sign in through Codex, then check the connection in Ada. Choose GPT-6-Astra, GPT-6-Sol or GPT-6-Luna. Ada discovers each exact model through the app-server and preserves your selection for dispatch. All three passed live requests in the verification account; use Test selected model to check a route on your account.
- **Zen:** the adapter is implemented, but the tested free Muse Spark route rejects Ada with a client eligibility error. It is not advertised as a working free route. See [model access](models.md).

A saved input remains on this PC if the server connection drops. Ada keeps reconnecting and sends queued input with its original identity. The server retries interrupted model calls and unusable output for conversation and tasks, with a delay of up to one minute between attempts. Each model call is recorded separately and may use more tokens or incur another charge. Authentication, quota, and model access errors still need you to fix the route.

## Find your way around

The detached left rail opens Conversation, Tasks, Apps, Memory, Costs and Recovery. Arrow keys, Home and End move through rail controls. Escape returns focus to the main window. The top composer remains available when changing views.

| Control | Result |
| --- | --- |
| Enter | Submit the current input |
| Shift + Enter | Add a line break |
| Escape or the close control | Hide the launcher |
| Ctrl + Shift + Space | Show or hide Ada, if the shortcut is available |
| Tray icon / Open Ada | Show Ada even if another app owns the shortcut |
| Tray / Quit desktop | End the desktop client; the server can continue |

The window opens above the screen center, expands with content up to its bound, and scrolls beyond that. Manual resizing takes priority until content or the active panel changes. Reduced motion disables spring travel. A dismissed launcher is different from a stopped task.

## Where your data lives

Default storage is `%LOCALAPPDATA%/Ada`, outside the repository and OneDrive. It includes `ada.sqlite`, managed assets, task workspaces, checkpoints, model credentials and desktop state. `ADA_DATA_DIR` selects an isolated directory for tests or a separate installation.

API keys saved through Ada use Windows DPAPI. Do not copy connection descriptors or credential files into Git. The descriptor contains the token for the local authenticated server. The renderer does not receive it.

An old capture-only server can still occupy a data directory after its desktop closes. Reopening a newer desktop does not make that server newer. If Ada reports an incompatible server, do not delete the database or start competing coordinators. Use a verified update/recovery path. The owner's legacy runtime was not replaced during this verification session.
