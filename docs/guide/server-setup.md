# Server setup and endpoints

[Manual (PDF)](../../output/pdf/ada-manual.pdf) | [Getting started](getting-started.md) | [Process diagram](../architecture/drawio/01-system-topology.svg)

Ada can run a client and server together, a server with its management window, or a client connected to another PC over Tailscale. Setup lets you choose these components and detects them during updates. [Devices and sync](../devices.md) explains pairing, periodic knowledge transfer, and offline behavior.

## Install on another Windows PC

Download `Ada-Setup-0.6.6.exe` from [Releases](https://github.com/zF4ke/ada/releases/latest) and run it on the other PC. Setup needs no admin rights. It installs the app under `%LOCALAPPDATA%\Ada\app`, adds Start Menu shortcuts, and registers an Apps & Features entry. Updates preserve your knowledge and task history. Uninstall removes the application and keeps its data in `%LOCALAPPDATA%\Ada`.

For a portable installation, copy the complete `release/Ada` folder and open `Ada.exe`. Keep `resources` and the other files next to the executable.

Developers can clone the repository, install Node 24.21.0, and run:

```powershell
npm run install:dependencies
npm run build
npm start
```

For an independent server, connect the providers on the new PC. DPAPI-protected keys are not portable account credentials. For Codex, sign in through Codex on that PC. Pair the servers through Devices to sync knowledge and files. Tasks and provider credentials stay local. A client-only installation uses its remote server's providers and tasks.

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

These commands do not install a Windows service. In Ada Server's Settings, enable **Start server at login** to run the packaged server when you sign in. Opening Ada normally also starts or joins its local server. The server enforces one coordinator per data directory. Do not delete its database or launch competing copies to resolve a version conflict.

Concurrent desktop and login launches share startup ownership and join the same initialization. The desktop waits for credential recovery and server readiness, records a classified startup failure when available and retries connection with a capped delay. Closing the launcher during startup cancels that desktop's wait; it does not turn a partially initialized server into ready evidence. A server deliberately paused in Ada Server stays paused until you start it there. Startup never loads an inference model.

## Update to a new version

Run the newer `Ada-Setup-<version>.exe`. Setup selects the installed components; uncheck one to retain its current version, then choose **Install Ada**. Quit Ada from its tray and close the server manager if Setup reports that the application is running. Closing the client window only hides it. Setup checks that its packaged source includes the selected evaluated runtime and engine changes, stops the server gracefully, and checks those source identities again before replacing the app directory. It preserves notes, tasks, settings, checkpoints and retained source history. **Open Ada** shows the client, or the manager for a server-only installation. The new server migrates the existing database at startup.

An older server may lack the shutdown endpoint. Setup refuses replacement while that server is still running, including when its executable lives outside the app folder. Stop it through its supported controls or restart Windows, then run Setup before opening the old server. Setup never force-stops an unknown or unresponsive server.

If Ada adopts another change after an installer was built, that installer can fail its source-preservation check. Integrate the named source commit, validate it and build a new installer. Reusing an outdated package would discard an adopted change. A post-shutdown refusal may leave the preserved server stopped; opening the installed desktop starts it again. See [source preservation](../research/installer-source-preservation-2026-10-09.md).

If Windows keeps an old application file locked after an update, Setup still completes. A separate cleanup process retries that exact previous-app backup after Setup closes. Opening the installed Ada retries any remaining previous-app backups. The backup is separate from notes, tasks, and settings.

If the installer refuses because the server is not answering, close Ada fully and run the Setup again. A manual portable upgrade follows the same order by hand: close the window, stop the server, replace the folder, reopen:

```powershell
$adaPackage = (Resolve-Path '.').Path
$adaData = Join-Path $env:LOCALAPPDATA 'Ada'
& (Join-Path $adaPackage 'resources\server\node.exe') (Join-Path $adaPackage 'resources\server\stop-server.cjs') "$adaData"
```

The stopper only acts on the server recorded in that data directory's `connection.json`, verifies the responding instance and exits without changes when the recorded process is gone. It never force-kills. An unresponsive server is a refusal, not permission to delete its files. Graceful shutdown drains model calls, owned tool processes and in-flight maintenance before releasing coordinator ownership.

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

Use a client-only installation and pair it through **Devices** with a code from Ada Server. Ada stores that server's identity and a separate client credential, then reconnects automatically. Its Tailscale listener defaults to port 43127 and binds only to the Tailscale address. Tailscale encrypts the connection. The local API still binds to loopback; do not edit or copy `connection.json` between PCs.

Attached files upload to the selected server before message delivery. Tasks and command tools execute on the server host. A remote client does not gain a local knowledge replica or change the host's installation by updating its own client.

## Moving data is separate from starting another installation

Do not run both PCs against a synchronized live SQLite directory. Install a separate server on each and pair them. Ada transfers knowledge snapshots and verified files, retains concurrent revisions for review, and propagates deletions. Both servers must overlap online for a transfer. Credentials, executable tasks, checkpoints, and self-change releases remain local. See [Devices and sync](../devices.md) and [Recovery](recovery.md).

To replace a host, use the checked [home server move](moving-server.md). Export keeps the old host stopped. Import verifies the complete transfer, preserves task history and deletions, and pauses unfinished work for resumption on the new host. Sign in to models and pair devices on that PC again.
