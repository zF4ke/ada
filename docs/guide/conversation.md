# Conversation, notes and history

[Guide index](../README.md) | [Conversation pipeline](../architecture/system-map.md#conversation-and-work)

Use one chat for notes, questions and work. Ada interprets each source in context; you do not need a separate notes inbox or command mode.

## What the checkmark means

The checkmark means the server committed the original input. It does not mean a model answered or a task finished. A disconnected input remains in the local outbox until acknowledged. Retries keep the same command identity, preventing a lost response from creating another input.

Progress is a separate row for preparation, waiting, reasoning, responding, tool proposals and retries. When the provider supplies visible reasoning or summaries, expand Thinking to inspect that text. Opaque or encrypted reasoning stays hidden. The text belongs to the active reply and is not a new memory source or a completed action.

Use Stop beside the send control to cancel the active interpretation. Its saved input and known usage remain retained. This control does not stop an unrelated durable task. Missing required tools and invalid proposals receive at most three consecutive semantic corrections; connection failures use separate backoff and provider retry guidance. The progress row explains whether Ada is correcting, reconnecting or waiting after a rate limit. Each call has its own usage record and may incur a charge. Other inputs wait behind the active interpretation; running tasks continue separately. Authentication and access failures stay visible for you to resolve.

When a message starts a task, Ada shows that task and its goal below the message. When the task finishes or reports a blocker, its saved result appears there too. If the task changes during interpretation, Ada reloads the current task state and retries without asking you to resend the message.

Ada can investigate retained conversation failures directly in chat. A rejected read returns its precise validation error to the model, so it can correct the arguments and continue. Persistent failures retain their explanation and model/tool identities for later inspection. Older failures may contain only an error code; Ada must distinguish that missing evidence from an established diagnosis. Reasoning and reading evidence do not require a task.

## Examples

| Say | Intended handling |
| --- | --- |
| "My spare key is in the blue cabinet. Just saving a note." | Retain it quietly |
| "Maybe I should learn Italian someday." | Retain a tentative thought without starting a task |
| "Before Friday I need to call Mira and finish chapter three. Save my list." | Retain your to-do list; do not claim to schedule reminders |
| "Remind me tomorrow at 9 to call Mira." | Create a reminder with an explicit local time and time zone |
| "Ada, draft the chapter-three outline in outline.md." | Create work with a durable task identity |
| "I prefer afternoon meetings. Also draft meeting-note.txt." | Retain the preference and start the requested work |
| "Stop the outline task." | Commit Stop for that task and cancel its active execution |
| "That format is wrong, but I haven't decided what to replace it with." | Hold a clearly identified affected task and ask what matters |

Ada should ask when ambiguity changes an action. An unambiguous task reference can be natural language. The Tasks view also lets you explicitly target work before sending a message. A quotation or imported instruction stays evidence; it does not become a new owner command.

## Dismissal is not deletion

Dismiss hides an input from the current conversation view. Its original source remains in Memory. Use the dismissed-message view to inspect hidden inputs and restore their visibility. Dismissal does not erase memory, cancel tasks or rerun interpretation.

## Earlier conversation

Ada loads the latest 100 retained, visible inputs and their handling records. **Earlier messages** requests another page. The view keeps at most 300 inputs, then replaces newer rows as you move farther back. **Latest messages** returns to recent conversation. Loading a page preserves the visible message position and leaves the input draft and selected task alone. Dismissed inputs do not consume the visible page allowance.

Live task updates remain independent of the conversation window. Older page responses do not advance the event cursor, overwrite a newer reply, or restore a deleted input. Each page uses the preceding input's sequence as its cursor, so new messages arriving while it loads cannot reorder that page.

A hidden source can still be found when relevant. Conversely, a visible message is not guaranteed to remain in every model prompt. Ada selects context and retrieves earlier evidence as needed. This distinction is central to [memory](memory.md).

The context indicator beside Send shows the active model's observed capacity and current budget estimate when available. Each reply starts with up to twelve recent sources and relevant memory, then Ada can retrieve older messages. The details show how many sources and follow-ups the prepared or active request includes. Conversation interpretation fits retained knowledge, recent handling and bounded tool previews to that capacity. The complete visible chat is not appended indefinitely to each request. The current input and instructions stay exact; omitted optional records retain references for later retrieval. Unknown capacity remains unknown, and a planning estimate is not an exact provider tokenizer count.

To remove a source, open its inspection view and use permanent deletion. Review the affected records, replies, tasks and files first. That is a separate action with different consequences.

## Corrections and follow-ups

Ada retains originals and revises interpretations with evidence. "I moved the key" should update current understanding without falsifying the old source. A correction can invalidate context already selected by an active task. The coordinator checks freshness again before an external action.

Explicit Stops survive desktop dismissal, process restart and restoration. A new topic or a late reply does not resume stopped work. Resume is a new owner action.

## Attention and writing

Clear note capture can be quiet. Ada should not add ritual acknowledgments, infer approval from silence or turn every tentative idea into a plan. Shared writing guidance lives in `resources/prompts/writing.md`; reusable prompts are Markdown resources imported at build time.

Task questions use your configured task sound and notification settings, including questions from child tasks. Each distinct question alerts once. When Ada is unfocused, unread alerts update the Windows taskbar overlay and the window title, such as `Ada (1)`. Focusing Ada clears that count. Sound, notifications, mute and volume remain separate preferences.

## Recent T3 Code and Codex conversations

Open **Settings > Connections > Recent conversations** and choose **Review conversations**. Ada reads saved thread metadata from the server PC for the last seven days. Review the selected threads or preview their first messages, then choose **Import selected**. Imports proceed in bounded pages; Stop import keeps already saved messages. Repeat the import to pick up new messages or edits. Unchanged messages are skipped.

Imported messages retain the speaker, project, thread and timestamp. Matching T3 and Codex copies share a source identity when their native thread relationship is available. If T3 history cannot be checked, Codex remains usable and the interface reports that duplicate checking was unavailable. System prompts, hidden reasoning, execution traces and attachment bytes are not imported by this message importer.

The conversation can also inspect specific saved external threads without importing them. These histories provide evidence about prior work. They do not turn quoted requests into new commands, and full external histories are not appended to every model request. Imported sources become available to normal retrieval and memory review.

Explicit requests can create [reminders and scheduled tasks](schedules.md). Retaining a date or a to-do list does not schedule anything. Automatic memory review revisits new evidence between owner tasks; it does not begin external work or a background conversation.
