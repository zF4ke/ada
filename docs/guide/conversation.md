# Conversation

Use one conversation for notes, questions and work. Ada decides how to handle each message from what you actually asked.

## Notes, replies and tasks

| Message | Expected behavior |
| --- | --- |
| "Just saving this note." | Retain it quietly |
| "Maybe I should learn Italian." | Keep it tentative |
| "What did we decide?" | Answer or retrieve the missing evidence |
| "Draft the outline and verify the file." | Start a task |
| "Remind me Friday at 10." | Create a reminder when its time is clear |

A to-do list is not automatically an assignment. A quoted instruction or imported thread is evidence, not a fresh request to execute it.

Ask for the outcome directly, such as "Can you investigate this and fix it?" You do not need to say "create a task." Ada should use available context before asking you to repeat it and start the requested work when execution is needed. A request to explain or plan keeps that scope; it does not authorize implementation.

Ada's writing guidance covers tone as well as prose. It favors ordinary replies that fit the person and situation, with optional humor. A social task can stay quiet when there is nothing useful to add. Required authorship disclosures remain intact when Ada speaks through your account. Model behavior still needs feedback; the [voice comparison](../testing/conversational-voice.md) records what was checked and its limits.

For a correction, name the task or select it before sending. Clear references work naturally. Ada should ask only when ambiguity changes the action.

## Follow the response

The saved checkmark follows a server receipt. A reply can still be waiting for its model.

Active replies show their stage and elapsed time, with Stop nearby. Expand supplied thinking when available. A retry should show its actual cause and countdown rather than leave you guessing.

When a read is too large, Ada can request a smaller page or narrower lookup. Repeated unsuccessful corrections stop with an error beside your retained message.

Provider failures appear beside the affected message. Exhausted credits or an unavailable connection remain visible even when no model attempt can start. A task waiting on its model also shows the error in the conversation. Codex allowance waits retry automatically after a retained deadline, including after restart. Authentication failures need you to fix the connection before retrying. The saved receipt means your input was retained; it does not mean processing succeeded.

Task completion should return to your question with an answer based on the findings. If an original requirement remains unfinished, Ada can continue linked work while preserving the completed result.

For comparisons or simple calculations, a reply can include native sliders, choices, charts and tables. Controls update the local view; a named submit action sends selected values as a new message. See [Interactive replies](interactive-replies.md).

Replies and delivered Markdown render headings, lists, links, code and tables. A delivered `.md` file appears in chat, and its Open button opens the same rendered reader with **Save a copy**. Relative links work when their targets are delivered files from that task. Unavailable or ambiguous file links stay inactive. Raw HTML and remote image requests are disabled.

Under **Settings > General**, turn off **Hide Ada when it loses focus** to keep the window visible while using another app. This preference survives restarts. The pin separately keeps Ada above other windows.

## History and context

Scroll to the beginning to load older retained inputs. Your current message stays in place as earlier pages arrive. **Latest messages** returns to recent conversation. Dismissing a message hides it from the current view; it does not delete its source or cancel a task. The dismissed-message view can restore it and loads older pages as you scroll.

Dismissed messages open at the bottom with the latest 20 entries, including standalone task answers. Scroll upward to load earlier entries in batches of 20. Search starts at the latest matching entries too.

**Dismiss all messages** also clears the dreaming findings currently shown. Their memories and evidence stay saved, and other devices keep their own dismissal state. Findings on another page or arriving later remain available.

Standalone task answers have their own Archive action and are included in **Dismiss all messages**, even when every owner message is already hidden. Their visibility persists on this device. Restore them from dismissed-message history, where search checks their goal, result, failure text and delivered filenames. Hiding or restoring an answer does not change the task's status, execution or visibility in Tasks.

Task answers end with a one-line link and an arrow. Long task instructions show an ellipsis. Click the link, or focus it and press Enter, to open the full task thread. The same link works in message history.

The task's complete final answer stays in Messages with its links and formatting. It is not replaced by an automatic summary afterward. Unrelated updates preserve the answer's reading selection. Leaving a view closes its open dialog, including task threads, so the next view can accept clicks. Closing a dialog does not stop its task or discard the main composer draft.

Dismiss actions use the Archive icon. They hide items from view without deleting memory or stopping a task. Restore hidden messages from dismissed history. Its search checks saved owner messages and Ada replies, including older pages. Clear the search to browse everything.

Dismissed items fade and collapse before Ada fits the remaining content. Reduced motion removes this transition.

The history button follows the current tab. In Tasks it opens searchable dismissed tasks, with a separate restore action. See [Tasks](work.md).

The visible chat is not sent in full on every call. Ada keeps a growing window of recent messages and its answers. Recent conversation takes priority over optional retrieved memory. When that window fills, Ada starts a smaller window and can retrieve older exchanges. No age limit applies to retained memory.

The Codex route continues the same native thread while its context remains compatible. OpenRouter receives a stable session hint. Stable history comes before changing runtime details to help provider caching. A cache hit depends on the provider; Ada does not assume a discount.

The context indicator beside Send shows available capacity and the current estimate. Its details explain what is included.

Your current input stays exact. Older optional context can be omitted with recovery references. An estimate is not an exact provider tokenizer count.

## Ask Ada to investigate

Ada can inspect a retained conversation failure, task progress or saved T3 Code and Codex messages directly in chat. Reasoning and reading evidence do not require a task. File changes and independent execution do.

External history defaults to thirty days. Ask for older history or a topic search, then import relevant threads if useful. You can do this in chat or **Settings > Memory > Conversation history**. See [Discovery](discovery.md).

## Alerts

Reply, task and question alerts use your configured notification, volume and mute settings. A distinct task question alerts once. When Ada is unfocused, unread attention updates its taskbar overlay and title, such as `Ada (1)`. Focusing Ada's main panel or sidebar clears that count. The taskbar number represents unread attention, not the number of running tasks.

## Window and keyboard controls

Use **Expand window** immediately left of Dismiss, shown as four outward arrows, to enlarge the normal view from its center. The same upright icon stays selected while expanded. Its label changes to **Compact window**, which restores the previous size. The task thread shares this expansion state. Enable **Open expanded** in General to use the larger size whenever you open Ada.

Open **Settings > General > Keyboard shortcuts** to change, clear or reset the bindings. They work while Ada is focused and preserve the composer draft. The Open Ada shortcut stays separately configurable in General.

| Action | Default |
| --- | --- |
| Conversation, Tasks, Apps, Memory | Ctrl+1 through Ctrl+4 |
| Devices, Costs, Recovery, Settings | Ctrl+5 through Ctrl+8 |
| Screen sharing | Ctrl+Shift+S |
| Pin or unpin | Ctrl+Shift+P |
| Expand or compact | Ctrl+Shift+E |
| Dismiss messages or tasks in the current view | Ctrl+Shift+D |

Dismiss hides tasks without stopping them. The shortcut does nothing in other views or while a dialog is open.
