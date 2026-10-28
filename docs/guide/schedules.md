# Reminders and future tasks

Say what should happen and when.

| Request | Result |
| --- | --- |
| "The report is due Friday. Just noting it." | Retained information |
| "Remind me Friday at 10 to check the report." | A reminder |
| "Start drafting the report Friday at 10." | A future task |

Ada asks when the action or time is materially unclear. A reminder delivers text; it does not start work.

## Manage a schedule

Open **Tasks > Scheduled**. Edit its text, local time, time zone or recurrence. Pause keeps it without firing; Cancel prevents future occurrences. Neither control stops a task already started.

Future tasks start on the route selected when the schedule was created. Their normal task controls still apply.

## Time and offline behavior

Schedules keep their chosen time zone, such as `Europe/Lisbon`. Changing the PC's zone does not move them.

Daily, weekly and monthly recurrence stays at the chosen local time. Later occurrences skip nonexistent clock-change times and missing month dates. Repeated clock times use the earlier instant.

The server must be running. After an overdue schedule, it delivers one catch-up occurrence and advances to the next future date. It does not replay every missed day.

Each occurrence has a durable receipt to prevent duplicate tasks after retries or restart. Schedules stay on their creating server; knowledge sync does not duplicate executable work.

## Notifications

While the desktop client runs, including when hidden in the tray, Ada shows each reminder in its own popup in the bottom-right corner of the screen. The popup doesn't take focus from other apps. It closes after 30 seconds, or stays while the pointer is over it. Open in Ada shows Messages. Reminders also stay in Messages and Tasks > Scheduled until dismissed. Messages shows the latest reminders after the current conversation, with their due date and local time. Scroll up to load earlier reminders. Dismiss removes that occurrence; it does not cancel a recurring schedule.

Settings > Sound has a Reminder popups switch. Reminders ring a louder bell twice, following the mute and volume settings. Ada makes up to three popup attempts without repeating the sound. Other alerts, such as finished tasks and new messages, only play their sound and add to the taskbar count. Ada doesn't use Windows notifications.

If the desktop client is fully quit, the server retains due reminders and the client catches up when it next starts. Ada can't show a reminder popup while its desktop client is stopped. Use history for finished and cancelled schedules.
