# Contracts and persistence

One server owns canonical mutation. A private SQLite worker commits related state together. Models and tool adapters run outside its transactions.

## The records that matter

| Record | Contract |
| --- | --- |
| Input and receipt | A stable command identity deduplicates retries. The original source is retained before interpretation. |
| Task and transition | Intent, revision and worker generation determine which continuation may advance. |
| Operation and attempt | Admission precedes dispatch. Every observed result keeps its real identity and outcome. |
| Knowledge revision | Exact evidence, expected base revisions and source authority are validated before commit. |
| Activation | Selected revisions and reviewed changes are checked again before effects. |
| Delivery | Committed events and durable receipts support reconnect without duplicate work. |

Conversation consequences, their task changes and their handling event commit together. Knowledge changes publish review and task-delivery obligations in the same transaction. A failure rolls back that change set. No transaction waits for a model, network request, tool or owner answer.

## Before and after an effect

Admission checks current task intent, authority, evidence and conflicting resource claims. Final dispatch checks narrow the interval in which a later Stop or correction could race the action.

A durable admission is not proof that the remote action happened. The adapter records what it observed. If Ada crashes after an external effect but before saving the result, recovery retains uncertainty and reconciles the external state. It does not infer failure from missing output or blindly replay the action.

A late result can be retained after Stop. It cannot resume the stopped task. Resource release requires verified cleanup or reconciliation, not merely an elapsed timeout. Task-owned descendants follow parent controls; independent tasks do not.

## Reconnect, deletion and restore

Clients merge receipts and events by stable identity. A snapshot includes its replay sequence. Losing an acknowledgment cannot create a new task under another identity.

Deletion follows retained dependencies, cached context, indexes and managed assets. Content-free markers prevent later import, sync or restore from resurrecting erased material. Checkpoints remain separate retained copies and their affected status must be visible.

A restore reconciles newer owner input, Stop intent, deletion markers and completed effects before scheduling. Compatible recovery preserves those facts. It does not promise to undo external actions.

## Source of truth

The actual contracts live in [protocol types](../../packages/protocol/src/index.ts), [persistence requests](../../apps/server/src/persistence.ts), [worker dispatch](../../apps/server/src/worker.ts), [conversation store](../../apps/server/src/conversation/store.ts), [work store](../../apps/server/src/work/store.ts) and [knowledge store](../../apps/server/src/knowledge/store.ts).

See [task execution](implemented-work.md), [schema boundaries](schema-notes.md) and [validation](validation-plan.md). Applied schema changes live in the versioned SQL migrations.
