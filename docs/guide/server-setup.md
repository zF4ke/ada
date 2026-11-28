# Server setup

Most PCs should use the installer with **Client + Server**. Choose **Server** for a background host or **Client** to use another PC's server.

## Installed server

Open **Ada Server** to start or stop the server. Choose whether Ada and the server start when you sign in under **Settings > General**; on a PC with only the server installed, that choice is in Ada Server. A manual stop stays stopped until you start it again. Closing the management window leaves the server running.

Setup installs under `%LOCALAPPDATA%\Ada\app` and retains data under `%LOCALAPPDATA%\Ada`. Updating preserves that data. Uninstall removes the application and keeps the retained home.

Use [Devices and sync](../devices.md) to connect PCs. Model credentials need setup on each independent server.

## Run from source

After building, run:

```powershell
$adaData = Join-Path $env:LOCALAPPDATA 'Ada'
node .\dist\server\main.cjs "$adaData"
```

Leave the terminal open. Ctrl+C requests shutdown. In another terminal, set the desktop to the same directory before `npm start`:

```powershell
$env:ADA_DATA_DIR = Join-Path $env:LOCALAPPDATA 'Ada'
npm start
```

A different directory means a different Ada home. Do not start competing coordinators against the same database.

## Portable build

Keep the complete package together and open `Ada.exe`. For a server-only terminal, run the bundled Node executable with `resources\server\main.cjs` and the absolute data directory.

These are ordinary user processes, not a Windows service. Use the server manager's startup settings for login behavior.

## When startup fails

Inspect `server-startup.json` in the data folder and the actual installed build. The [recovery guide](recovery.md) explains safe next steps. Do not delete the database to clear a startup error.
