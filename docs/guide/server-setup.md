# Server setup and endpoints

[Manual (PDF)](../../output/pdf/ada-manual.pdf) | [Getting started](getting-started.md) | [Process diagram](../architecture/drawio/01-system-topology.svg)

Ada currently runs its desktop and server on the same Windows PC. You can install and start it on another Windows x64 PC as a separate installation. Connecting a desktop on PC A to a server on PC B is not implemented yet. There is no remote server URL field or supported `ADA_SERVER_URL` setting.

## Install on another Windows PC

Run `npm run installer` in the repository, then run the produced `release/Ada-Setup-<version>.exe` on the other PC. The per-user Setup needs no admin rights. It installs the app under `%LOCALAPPDATA%\Ada\app`, adds Start Menu and desktop shortcuts, and registers an Apps & Features entry. Owner data stays in `%LOCALAPPDATA%\Ada` and is never touched by install, upgrade or uninstall.

Alternatively, copy the complete portable `release/Ada` folder to the other PC and open `Ada.exe`. Keep `resources` and the other files next to the executable. Or clone the private repository on that PC with an authorized GitHub account, install Node 24.21.0, and run:

```powershell
npm ci
npm run build
npm start
```

Connect the providers on the new PC. DPAPI-protected keys from the old machine are not portable account credentials. For Codex, install/sign in through Codex on the new PC. Notes and task state do not automatically synchronize between installations.

## Start only the server from source

From the built repository, choose a local data directory and run:

```powershell
$adaData = Join-Path $env:LOCALAPPDATA 'Ada'
node .\dist\server\main.cjs "$adaData"
```

Leave this terminal open. The server can run without the desktop. Ctrl+C requests shutdown. Opening a desktop later with the same data directory connects it to the existing server.

In a separate PowerShell terminal, from the same repository:

```powershell
$env:ADA_DATA_DIR = Join-Path $env:LOCALAPPDATA 'Ada'
npm start
```

`ADA_DATA_DIR` configures the desktop's data directory. The standalone server receives that directory as its command-line argument. Use the same absolute directory for both. A different directory creates an independent Ada with separate data and work.

## Start only the server from a portable package

From the folder containing `Ada.exe`:

```powershell
$adaData = Join-Path $env:LOCALAPPDATA 'Ada'
& .\resources\server\node.exe .\resources\server\main.cjs "$adaData"
```

For a detached server, use a hidden process with an explicit working directory:

```powershell
$adaPackage = (Resolve-Path '.').Path
$adaData = Join-Path $env:LOCALAPPDATA 'Ada'
$adaNode = Join-Path $adaPackage 'resources\server\node.exe'
$adaEntry = Join-Path $adaPackage 'resources\server\main.cjs'
Start-Process -FilePath $adaNode -WorkingDirectory $adaPackage `
  -ArgumentList @('"' + $adaEntry + '"', '"' + $adaData + '"') `
  -WindowStyle Hidden
```

This does not install a Windows service or boot-time startup. Usually opening Ada normally is simpler: it starts or joins the detached server itself. The server enforces one coordinator per data directory. Do not try to solve an existing server/version conflict by deleting its database or launching another copy against the same live files.

## Update to a new version

Run the newer `Ada-Setup-<version>.exe` and select **Install Ada** in its setup window. If it finds Ada running, choose **Quit desktop** from Ada's tray icon, then select **Try again**. Closing Ada's window only hides it. Setup stops the running server gracefully, copies the new application to a staging folder, and replaces the app directory after copying finishes. It leaves notes, tasks, settings, and checkpoints in the data directory. Select **Open Ada** when setup completes. The new server migrates the existing database at startup.

An older server may lack the shutdown endpoint. If it runs from another folder, Setup installs Ada and asks you to restart Windows before opening it. If it uses the app folder, restart Windows and run Setup again. Setup never force-stops the server during an update.

If Windows keeps an old application file locked after an update, Setup still completes. A separate cleanup process retries that exact previous-app backup after Setup closes. Opening the installed Ada retries any remaining previous-app backups. The backup is separate from notes, tasks, and settings.

If the installer refuses because the server is not answering, close Ada fully and run the Setup again. A manual portable upgrade follows the same order by hand: close the window, stop the server, replace the folder, reopen:

```powershell
$adaPackage = (Resolve-Path '.').Path
$adaData = Join-Path $env:LOCALAPPDATA 'Ada'
& (Join-Path $adaPackage 'resources\server\node.exe') (Join-Path $adaPackage 'resources\server\stop-server.cjs') "$adaData"
```

The stopper only acts on the server recorded in that data directory's `connection.json` and exits without changes when nothing is running. It never force-kills: an unresponsive server means close Ada and retry rather than deleting files.

## How the local endpoint is configured

The server binds `127.0.0.1` on an available port chosen by Windows. It writes `connection.json` in its data directory, containing the port, instance identity, PID and authentication token. The desktop reads that descriptor and verifies `/v1/health` before connecting. The port and instance may change after restart. You do not manually choose a port or paste an endpoint into the UI.

To check the endpoint on the same PC without printing its token:

```powershell
$adaData = Join-Path $env:LOCALAPPDATA 'Ada'
$adaConnection = Get-Content -Raw (Join-Path $adaData 'connection.json') | ConvertFrom-Json
$adaEndpoint = 'http://127.0.0.1:' + $adaConnection.port
$adaHeaders = @{ Authorization = 'Bearer ' + $adaConnection.token }
$adaHealth = Invoke-RestMethod -Uri ($adaEndpoint + '/v1/health') -Headers $adaHeaders
if ($adaHealth.instanceId -ne $adaConnection.instanceId) {
  throw 'The endpoint belongs to a different server instance.'
}
$adaHealth | Select-Object version, instanceId, maintenance, runtimeFailed
```

If the descriptor is absent, start the server with that directory. If it exists but the health request fails, it may describe a stopped server. Reopen Ada to use its normal startup/recovery path. Never publish the descriptor or its token in an issue or commit.

## Remote endpoint support

Replacing `127.0.0.1` with a LAN or Tailscale address in a copied descriptor will not work. The server only listens locally, and the client constructs a local URL. Parts of screen capture, file handling, credential storage and engine replacement also assume local process ownership.

A supported remote setup needs explicit server-address/authentication configuration, encrypted transport and reconnect behavior, plus a clear split between host tools and client screen sharing. That is additional implementation, not an undocumented configuration switch. Opening a firewall port alone cannot add it. This guide does not claim that remote access is complete.

## Moving data is separate from starting another installation

Do not run both PCs against a synchronized live SQLite directory. Checkpoints retain local data and referenced assets, but a complete cross-machine migration procedure is not yet verified. Reconnect credentials on the destination and keep the original installation available until the destination data and capabilities have been checked. The current checkpoint and restoration semantics are explained in [Recovery](recovery.md).
