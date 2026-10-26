# Get started

<p align="center"><img src="../images/banners/welcome.png" alt="Ada's mark beside a connected path leading forward" width="800" /></p>

Install Ada, connect a model, then ask for something useful.

## Install

1. Download the Windows installer from [Releases](https://github.com/zF4ke/ada/releases/latest).
2. Choose **Client + Server** for this PC. Choose **Client** only when another PC will run your tasks.
3. Open Ada. In **Settings > AI providers**, connect a provider or sign in to the supported subscription route.
4. Choose an enabled model.

Setup includes Ada's Node runtime and needs no administrator rights. Updates preserve retained data. The build is unsigned, so Windows may show a publisher warning.

For a second PC, use [Devices and sync](../devices.md). The server can keep running after the desktop closes.

To encrypt retained data, open **Settings > Memory > Data protection** and set a master password. Windows unlocks the data automatically during everyday use. Read [Data protection](data-protection.md) before enabling it, especially if you plan to move the whole server to another PC.

## Try a conversation

> My spare key is in the blue cabinet. Just saving a note.

Ada should save the note without starting a task. An open circle means received. Processing, failed, stopped and needs-input states have their own indicators. A checkmark means fully processed, including a saved note that needs no reply.

Now ask a question or request work:

> Create a CSV with these three rows, read it back and check the total.

The task appears in **Tasks** and its progress remains visible in chat. Open its thread to inspect tool calls and results. Use **Stop** when you want execution to end.

## Find your way around

| View | Use it for |
| --- | --- |
| Conversation | Notes, questions, requests and follow-ups |
| Tasks | Work in progress, questions, results and schedules |
| Memory | Search retained information and inspect evidence |
| Apps | Programs Ada has built and registered |
| Costs | Available token and charging records |
| Recovery | Checkpoints and runtime recovery |
| Settings | Models, connections, sound and other preferences |

The composer stays available as you move between views. Its context indicator sits beside Send or Stop.

The sidebar follows Ada when you switch back from another app. It stays hidden in the compact screen-sharing companion.

In **Settings > Display**, adjust **Window size** and **Interface scale** with **−** and **+**. Automatic height keeps short content compact; turn off **Fit window to content** for a fixed size. See [Display and window size](display.md).

## If something fails

Read the specific error and try the relevant recovery action. You can ask Ada to inspect a retained failure. A missing provider, offline server and invalid tool call need different fixes.

Your draft and queued messages keep their identities through reconnection. Do not delete Ada's data folder to repair a connection. See [Recovery](recovery.md).
