# Conversation handling

Ada can reason and reply in ordinary conversation. A task is created when the requested work needs its own continuing execution, not as a prerequisite for thinking.

## From message to consequence

The client saves a stable command in its outbox. The server commits the original source and receipt before interpreting it. A saved checkmark confirms storage; the separate handling state records whether interpretation is pending, active, finished or failed.

The interpreter uses nearby conversation, current task intent and selected knowledge. It can reply, quietly retain a note, ask a question, start work or change existing work. Consequences cite exact spans of the current source. Their knowledge changes, task commands and handling event commit together. Invalid evidence rolls back the transaction.

## Corrections and diagnosis

Direct Stop commits task intent immediately. Natural language first needs interpretation. A stale interpretation cannot override a newer owner control or reopen finished work. Clear targeted corrections can hold the affected task while unrelated work continues.

Failures retain their phase, validation detail and request identity. Read-only diagnostics and saved thread tools let Ada investigate without starting another task merely to retrieve evidence. Tool errors are feedback for the next decision, not a reason to pretend the action succeeded.

## Returning after work

A task result creates a durable conversational follow-through opportunity. Ada uses the actual result and current conversation to answer the original question, identify unfinished scope or explain a blocker. This reply is distinct from the task's mechanical completion summary. It does not grant permission to restart cancelled work.

History is paged. A retrieved old message remains historical evidence, not a new instruction. Dismissal hides messages on that client and can be reversed; it does not delete sources or stop work.

Source: [interpreter](../../apps/server/src/conversation/interpreter.ts), [store](../../apps/server/src/conversation/store.ts), [diagnostics](../../apps/server/src/conversation/diagnostics.ts), [follow-through](../../apps/server/src/conversation/follow-through.ts). See the [conversation guide](../guide/conversation.md) for controls.
