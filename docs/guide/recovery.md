# Recovery and updates

Keep Ada's retained data. A failed connection is not a reason to delete its database.

## Choose the right action

| Situation | What to do |
| --- | --- |
| The desktop disconnected | Check whether Ada Server is running and which server the client uses |
| A model request failed | Inspect the provider or tool error; retry only after understanding the cause |
| A task is waiting | Read its waiting reason or answer its question |
| A change is wrong | Give Ada a correction, or inspect Recovery for restoration options |
| Setup says Ada is open | Quit the installed desktop from its tray menu before replacing its files |

Quitting the desktop, stopping the server and stopping a task are different actions. Closing a window can leave the tray process running.

## Checkpoints

Open **Recovery** to create or inspect a checkpoint. It includes a consistent database and referenced managed files. Pin a point you want to keep.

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
