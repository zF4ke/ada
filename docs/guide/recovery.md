# Recovery and updates

Keep Ada's retained data. A failed connection is not a reason to delete its database.

## Check for updates

Open **Recovery > Updates**. Ada checks release metadata after startup and every six hours. **Check automatically** turns those checks off or on. Stable releases are the default; enable **Include experimental releases** to see experimental builds too. **Check now** runs a check immediately. Choose **Cancel check** to stop it.

Server-only installations have the same update controls under **Ada Server > Recovery**.

Availability appears only as a count on Recovery. A check never downloads code, starts a build, changes plugin access or restarts Ada.

For Ada, choose **Download update**. You can cancel the transfer. Once the installer passes its size and SHA-256 checks, choose **Review in Setup** and select what to install. Setup retains its component, plugin and source-preservation checks. This updates components on this PC, not a connected remote server's application.

Private Ada releases use your existing GitHub CLI sign-in on this PC. If access is missing, install GitHub CLI and run `gh auth login` once. Ada never opens sign-in automatically or copies a token into its settings. Plugin checks can still work while release access is unavailable.

Matching desktop and local server parts appear in one plugin row. The Recovery count follows those rows. Themes appear only for the desktop library.

Choose **Update all** to download the available plugin updates for one review, or **Download and review** beside a single plugin. Each plugin shows its transfer progress. Read the requested access and connected sites, then choose **Apply updates**. A disabled plugin stays disabled. Each library receives one combined selection. Follow preparation and any **Review and apply** action in **Settings > Plugins**. The working version stays active while a required build runs. Superseded installed versions are removed after replacement succeeds. Ada's application update keeps its separate Setup review.

Use **Cancel update** in Recovery to stop a plugin download or its checks/build. Ada waits for cleanup and keeps the working selection. The control stays available after changing tabs or restarting. Cancelling does not undo an update that has already applied.

Automatic plugin discovery covers installed catalog packages and bundled packages in the official catalog. Git, folder and archive installations keep their manual **Update** action in Plugins. A failed check appears in Recovery with **Check now** available for retry.

## Choose the right action

| Situation | What to do |
| --- | --- |
| The desktop disconnected | Check whether Ada Server is running and which server the client uses |
| A model request failed | Inspect the provider or tool error; retry only after understanding the cause |
| A task is waiting | Read its waiting reason or answer its question |
| A change is wrong | Give Ada a correction, or inspect Recovery for restoration options |
| Setup says Ada is open | Quit the installed desktop from its tray menu before replacing its files |

Quitting the desktop, stopping the server and stopping a task are different actions. Closing a window can leave the tray process running.

## Update a customized Ada

If Ada has adopted changes that the installer does not include, Setup opens **Review update**. **Keep my plugins and changes > Prepare compatible update** rebuilds retained package inputs with the incoming source and runs checks without model calls. The working version keeps running during preparation. **Review prepared update** opens the exact checked package for installation. Failed preparation retains the current release and repair inputs.

For conflicts, **Repair with Ada** retains the installer's verified source and runs a merge workspace using Setup's runtime. It works even when Ada Server is not installed. Setup shows progress and offers model setup when needed. Follow the task and review the combined candidate before activation. See [Plugins](plugins.md) for package preservation and [Personal source](personal-source.md) for local Git, manual fork URL and GitHub CLI setup.

**Use this installer's version** deactivates those local changes and installs the downloaded build. Notes, tasks, settings, managed source and retained releases remain on disk. The previous selected release stays available in Recovery. Restoration still checks data compatibility; retaining old code does not make it compatible with a newer database schema. Restoring a runtime is separate from restoring a database checkpoint.

Setup checks the reviewed source again after the server stops. If another change was adopted meanwhile, reopen Setup and review the choices again. Replacement cannot bypass invalid release seals, unsupported data versions or data-protection requirements.

An older installer that only reports missing adopted source does not have this choice. Download a current installer from [Releases](https://github.com/zF4ke/ada/releases/latest).

## Restore a code version

In **Recovery**, choose **Restore previous version** under **Server version** or **App version**. This opens a picker and does not change anything yet. Choose a previously running version retained on this PC, then confirm **Restore**. Cancel leaves the current version active.

Ada keeps the active code version and one fallback for each runtime or engine selection. After a healthy startup, it removes executable payloads from older settled changes. Candidates awaiting review and unfinished updates stay protected. Small sealed manifests and source history remain for provenance; they are not selectable installed versions.

Ada checks the retained files before switching. A server restore restarts the server; an app restore restarts the app and server. Your notes, tasks and files stay. Builds needing a separately checked storage migration are unavailable in the picker.

## Checkpoints

Open **Recovery** to create or inspect a checkpoint. It includes a consistent database and referenced managed files. Pin a point you want to keep.

Ada caches successful listing checks on the server, including across restarts. Unchanged copies do not need another full hash scan just to display the list. Changed files invalidate that receipt; restoration always verifies the complete copy again. The first check of an uncached copy can still take time.

Ada also creates a checkpoint before switching to a self-modified runtime. These automatic recovery points appear even if you never create one yourself. Each is a database snapshot, so an oversized database makes every checkpoint expensive.

Automatic retention targets one unpinned checkpoint with a 1 GiB budget. It preserves a usable fallback even if that copy alone exceeds the budget. Explicit pins and checkpoints needed by an active runtime or engine update remain protected. Ada removes eligible older copies before starting another backup and checks available disk space first. Compact backups exclude unused database pages.

Restoration previews the change and preserves newer independent input, Stop intent and deletion markers. Model settings have their own restore operation. A memory restore does not silently change provider access.

A checkpoint is a local recovery point, not an encrypted off-site backup. It cannot unsend a message or undo another application's action.

## Ask Ada to improve itself

> Fix this behavior, compare it with the current result, test the change and verify that the new runtime is active.

Ada prepares isolated source changes, evaluates them, packages exact bytes and requests adoption. It checks server and desktop readiness after the switch. A request to adopt is not proof of adoption.

If the running source changed meanwhile, Ada must rebase and re-evaluate. Earlier passing tests do not qualify different code.

Prompt changes reach later calls after the new runtime starts. A new direct tool also needs a schema and working dispatch. Verified toolkit actions can extend an application through its existing bridge.

## Where to look

Ask Ada to inspect its environment and the failed operation. Its retained data normally lives in `%LOCALAPPDATA%\Ada`; source development has its own checkout and candidates.

Do not remove managed source, workspaces or releases while work is using them. [Development](development.md) explains the code and setup paths. To replace a PC, use [Move a server](moving-server.md).

## Startup delays

The opening window shows whether Ada is checking permissions, repairing them or waiting for another Ada process. It shows elapsed time without guessing a completion percentage. Permission repair is separate from content encryption and model startup.

For a server startup failure, inspect `server-startup.json` in its data folder. `protecting-data` identifies the permission phase. The `protection` field includes the last helper stage, cumulative helper time, total elapsed helper time and completed stage durations in milliseconds. Waiting, path validation, ACL checking, repair and verification have separate timings. A slow repair measurement alone does not identify the Windows operation inside that repair.

Permission provisioning has its own five-minute bound. Other startup work retains its ordinary inactivity and recovery limits. A server that finishes after its launcher times out can record its own ready outcome. A later client also reconciles authenticated health when the connection's launch identity and server PID match that retained attempt. A healthy connection to another server does not clear the failure.

Keep the data folder and its permissions intact. A startup timeout does not authorize deleting retained data or granting broader access.

## Disk use

Workspaces contain isolated candidate source, dependencies and build output. Ada checks for obsolete candidates every two minutes. Completed candidates normally become eligible after two minutes, or after thirty seconds when less than 16 GiB is free. It also cleans older superseded candidates while retaining the newest one for an unfinished task. A worker can clean its own older candidates between steps, before its next model call, so continuous work does not postpone cleanup until completion. Its exact task claim must still be current, and every task operation must have released its resources. Other active workers, unfinished evaluations and runtime rollback references still prevent removal. Uncommitted source stays intact; recognized generated dependency and build folders can be cleaned separately when unused.

Generated cache cleanup covers ignored, untracked `node_modules`, `dist`, `release` and `artifacts/development/toolchain` folders. Other artifact files and observed evidence remain intact.

Task events retain public state and original owner answers. The current task keeps its working context, and the operation journal keeps original requests and results. Events do not need another full copy of that context on every update.

Older installations can contain repeated context snapshots. The offline [journal compaction procedure](development.md#compact-an-older-task-journal) removes these duplicate event payloads while retaining canonical records and history cursors. Deleting the live database would discard retained data and is not a cleanup procedure.
