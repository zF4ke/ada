# Implemented conversation handling

This historical implementation report records the initial conversation interpreter. Its retry and acceptance notes describe that slice. Current automatic retry, model routing and history behavior are documented in the [conversation guide](../guide/conversation.md), [model guide](../guide/models.md) and [verification guide](../guide/validation.md).

The server interprets newly accepted chat input and connects it to task execution. This implements the persistence and routing mechanisms for #23. Live model evaluation, full knowledge integration, and long-history acceptance remain open.

## Receipt, interpretation, and effects

The original source and stable receipt commit before interpretation. A separate handling record tracks pending, interpreting, handled, needs-input, or failed status. A saved checkmark means receipt. It does not mean that Ada understood the message or completed its requested work.

`ConversationInterpreter` processes input in conversation order using the selected enabled model. No idle model loop runs. When model access is unconfigured, new sources remain pending. Connecting or changing model configuration wakes the interpreter. The migration retains older capture-only history without automatically executing old requests.

Before inference, Ada persists the complete request and attempt identity. An existing recorded result can be reused after a restart. A provider interruption remains an interruption; explicit Retry creates a fresh accounted attempt. No transport retry hides extra model calls.

OpenRouter tool validation now retains bounded diagnostic paths, schema keywords, and the failure category. It does not retain invalid argument values in those diagnostics. The conversation interpreter can make one correction call using the original context and validation result. The entire rejected batch remains unexecuted, including any individually valid calls. The correction marker and request identity are durable before dispatch; a second validation failure stops automatic correction. Both model calls keep their costs. Refusals, interrupted streams, provider failures, and source-evidence commit failures do not enter this path. The correction instructions live in `resources/prompts/tool-correction.md`.

The model proposes zero or more consequences. A note can remain quiet; a tentative thought keeps that distinction; a reply can accompany a task request. Every consequence names an exact UTF-16 source span and matching quote. SQLite retains those spans against the original source revision. Shape and reference validation do not prove that the model interpreted the source correctly.

The final commit includes all consequences, any task commands, their transitions, and the handling event in one database transaction. Failed evidence validation or a failed event insert rolls everything back. Repeating a committed interpretation returns its prior result without creating more tasks. Different consequences under that identity conflict.

## Task references and corrections

The model receives task identities, goals, intent, status, and revisions. It can route natural references or use the optional target selected with the task's reply icon. The target is retained with the draft and submitted command. Selecting it does not itself change task intent.

Definite controls become Work commands. Ordinary execution progress may occur while inference runs. The commit can rebase across execution transitions, but not across a newer owner control, steering, or hold. Stop still targets the explicit task identity. A stale interpretation cannot reopen completed work.

An unresolved correction with a definite task target can place a hold on that task and ask a question. Other tasks continue. A later source can resolve the hold by applying a task change or recording its withdrawal. Applied resolution must accompany steering, pause, or stop. These changes commit with the source handling. Raw receipt of an ambiguous message does not promise that a process has stopped.

## History and presentation

The interpreter receives the original receipt timestamp for the current source and history entries, alongside a separate current UTC clock and local runtime time zone. This supplies evidence for relative dates without pretending receipt time identifies the authoring time zone of an imported or older source. Prepared requests retain their original context through recovery; an explicit retry rebuilds context while preserving the source timestamp. Personal to-dos are retained information unless assigned to Ada. Retaining a deadline does not schedule a reminder.

Initial context contains recent sources and their handling, follow-ups that may supersede the current request, and current knowledge candidates. A read-only history tool searches literal text and pages in either direction. Knowledge search and exact revision inspection provide further evidence. Retrying an older failure therefore exposes later corrections or cancellation rather than recreating its original context. Retrieved text is evidence, not new owner instructions. Task activation and correction admission are described in [retrieval](implemented-retrieval.md).

The desktop receives handling changes through the same ordered event stream as receipts and task changes. Replies appear below their source. Quiet notes do not produce placeholder replies. Interpretation errors offer Retry. Dismissal hides a source and its replies locally; it neither deletes knowledge nor stops a task. Stop and Pause remain separate direct controls.

## Evidence and limits

Tests use actual SQLite transactions and the private worker. They cover mixed consequences, duplicate commit after reopening, stable receipts, replay, source-span validation, full rollback, targeted holds, later resolution, progress rebasing, newer owner controls, migration of capture-only history, and recovery of a prepared model result. Scripted responses exercise the interpreter and its history tool. Packaged Windows checks cover replies, quiet capture, task targeting, draft reload, and narrow-window layout.

These fixtures do not measure whether a live model recognizes subtle mixed messages or resists quoted instructions. They do not establish full history coverage or safe reconsideration of every failed old request whose meaning changed in later conversation. Those cases remain required before closing #23. Notes can now retain [typed knowledge](implemented-knowledge.md) with exact evidence and scoped meaning. Tests verify a preference revision without duplicate provisional statements and preserve both original sources. Learned abilities and semantic relationship quality remain unfinished.
