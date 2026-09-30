# Reminders and future tasks

Ask Ada explicitly to remind you or start work at a specific time. "The report is due Friday" saves information. "Remind me Friday at 10 to check the report" creates a reminder. "Write the report Friday at 10" creates future work when that is your actual request.

A reminder delivers its text and starts no task. Future work starts a normal task on the model route selected when you created the schedule. Its existing Pause and Stop controls still apply. Ada asks when the action or time is unclear.

Open Tasks, then Scheduled, to inspect upcoming schedules. You can edit their text, local date and time, time zone and recurrence. Pause keeps a schedule without firing it. Cancel prevents its future occurrences. Neither control stops work that has already started. Show history reveals finished and cancelled schedules.

The time zone is an IANA name such as `Europe/Lisbon` or `America/New_York`. Changing your PC's time zone does not move an existing schedule. Daily, weekly and monthly recurrence stays anchored to the original local date and time. Clocks sometimes skip a local time or repeat it. Ada asks for another time when the first date falls in a skipped interval. Later recurrence skips those intervals and uses the earlier instant when clocks repeat a time. A monthly schedule for the 31st skips months without that date.

Schedules survive server restarts. When the server resumes after an overdue time, Ada delivers one catch-up occurrence for each overdue schedule, then advances recurring schedules to their next future date. It does not replay every missed day. The delivery shows the original due time and the actual firing time in the retained record. Each occurrence has a durable receipt; repeated polls and restarts cannot create the same task again.

The desktop sends each new reminder to Windows once on that PC. It commits a delivery cursor before sending the notification, so a crash in that small interval can suppress the popup. The retained reminder remains in Tasks until you dismiss it. More reminders and First reminders page through a large unread backlog. Notification delivery has its own cursor and continues even when you leave older reminders unread. Dismissal acknowledges the reminder on its server. A standalone client receives reminders from its selected server. Schedules execute on their creating server and do not replicate as runnable work through knowledge sync.

Restoring earlier memory preserves schedule controls and occurrence receipts. Deleting the source request cancels its pending schedule and removes its retained reminder text. Schedules require the server to be running; the installer can start the server with Windows. Offline delivery catches up when that server next runs.
