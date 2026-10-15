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

## Context and caching

The bootstrap carries forward the previous committed request's retained history and appends new exchanges. It reloads their current sources and outcomes from storage. Prompt views omit duplicate source spans and interactive view definitions, while keeping the owner's exact words, Ada's answers and committed task controls.

Projection gives recent conversation priority over optional retrieval. The ordinary input target remains 24,576 estimated tokens. If the growing history no longer fits, it rolls over to the latest four exchanges where capacity permits, leaving room to append again. Provider rejection can shrink that window further. Older evidence stays retrievable through `conversation_history`.

The provider input places stable exchanges chronologically before the current source, clock and retrieved memory. OpenRouter receives `session_id` and Ada retains reported cache-read and cache-write token counts. Missing counts remain unknown. Provider cache rules still determine actual reuse and charges. See [OpenRouter caching](https://openrouter.ai/docs/guides/best-practices/prompt-caching) and [OpenAI caching](https://developers.openai.com/api/docs/guides/prompt-caching).

Codex also reuses its live native thread across owner messages. Only a committed interpretation supplies the previous tool result; a model proposal alone cannot acknowledge itself. New current-source context accompanies that result. Removed or revised retained exchanges, erasure, window rollover, incompatible configuration and oversized prior calls rebuild from canonical records. Server restart loses the inference cache, not the conversation. Old requests remain context and cannot authorize duplicate actions.

`tests/conversation-cache.test.ts` covers append, rollover, erasure and committed receipts. `tests/codex-continuity.test.ts` checks real RPC continuation and invalidation against a fake native server. `scripts/evaluate-conversation-continuity.ts --live` exercises an isolated four-message conversation through 6.1 Sol on low; its default invocation makes no inference request.

Source: [interpreter](../../apps/server/src/conversation/interpreter.ts), [store](../../apps/server/src/conversation/store.ts), [diagnostics](../../apps/server/src/conversation/diagnostics.ts), [follow-through](../../apps/server/src/conversation/follow-through.ts). See the [conversation guide](../guide/conversation.md) for controls.
