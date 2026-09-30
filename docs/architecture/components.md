# Component reference

[Diagrams](system-map.md) | [Feature directory](../guide/features.md) | [Exact tool arguments](../guide/tool-reference.md) | [Class inventory](class-inventory.md)

Read the overview for process ownership, then open the named component canvas. Each section identifies its input, durable data, actions, result and failure behavior. [Validation limits](../guide/validation.md) are separate from implementation presence.

## Devices and independent replicas

Version 0.6.0 adds [Devices](../../apps/server/src/devices/service.ts), [knowledge transfer](../../apps/server/src/knowledge/transfer.ts), the [server manager](../../apps/desktop/src/server-manager.ts), and [remote client connections](../../apps/desktop/src/remote-connection.ts).

Each server owns one database and task runtime. Devices binds an authenticated listener to its Tailscale address, remembers paired identities, schedules pulls, and retries offline peers. Knowledge transfer exports a dedicated SQLite snapshot, verifies files, merges revision ancestry, and retains concurrent heads for review. Deletions cancel transfers and use the normal erasure lifecycle. A client-only installation proxies conversation requests to its paired server and uploads attachments before delivery.

The installer records component roles in `installation.json`. The client and manager use separate instance locks and share renderer controls. Updating one installed component retains the other. [Devices and sync](../devices.md) documents setup and transfer boundaries.

## Desktop and connection

Canvases 01 and 13. Source: [ConversationClient](../../apps/desktop/src/conversation.ts), [LocalStateStore](../../apps/desktop/src/local-state.ts), [connection](../../apps/desktop/src/connection.ts), [preload](../../apps/desktop/src/preload.ts), [presentation](../../apps/desktop/src/presentation.ts).

| Part | Input and owned data | Work and output |
| --- | --- | --- |
| React views | Draft, selected task, snapshots and displayed panels | Present status and emit typed bridge commands. They do not hold the server token or own task scheduling. |
| LocalStateStore | Draft, outbox command identities, queued task controls/app actions, dismissed IDs | Serialize file writes through a temporary file, sync and rename before accepting the saved state. Preserve a concurrently edited draft. |
| ConversationClient | Local commands, server receipts, snapshots and event sequence | Send pending commands, reconcile acknowledgments, replay committed updates and keep reconnecting with a capped delay without creating duplicate source identities. |
| Connection management | Data-directory descriptor, authenticated server identity and process ownership | Connect or perform bounded startup/recovery. A healthy independent server can outlive the client. |
| Presentation | Measured height, content revision, reduced-motion preference and native resize events | Retarget the height spring, clamp to the work area and maximum automatic size, and let manual resize win until content changes. |
| Rail and floating views | Selected view, application/artifact identity and native window lifetime | Navigate or display the same server-backed object in another window. Closing that window does not complete or cancel its task. |

If local state cannot be read, the client reports the failure rather than discarding it. Hiding, quitting, losing the server connection and stopping a task have separate consequences. Screen capture selection is deliberately not a persisted authorization to resume sharing after restart.

## HTTP and persistence

Canvases 01 and 12. Source: [HTTP handlers](../../apps/server/src/http.ts), [Persistence](../../apps/server/src/persistence.ts), [worker dispatch](../../apps/server/src/worker.ts), [ConversationStore](../../apps/server/src/store.ts).

The loopback API checks authentication and parses commands. `Persistence` gives private typed methods to runtime modules and sends identified requests to one SQLite worker. The worker dispatches to stores sharing the same connection. Model, network and native-tool calls happen outside database transactions.

An input capture transaction writes the source revision and receipt with its pending handling/client event. Interpretation can commit knowledge and task consequences together. Work transactions preserve task transitions, attempts, claims and pending delivery. The client reads a coherent snapshot plus ordered committed events. This is current state with a journal and pending obligations, not a claim of full event sourcing.

If the worker fails, pending calls reject and new storage calls fail. The coordinator cannot claim successful admission without a committed storage result. A failure after an external dispatch has different semantics; the task section below explains uncertainty.

## Conversation interpretation

Canvas 02. Source: [interpreter](../../apps/server/src/conversation/interpreter.ts), [InterpretationStore](../../apps/server/src/conversation/store.ts), [consequence validation](../../packages/protocol/src/interpretation.ts).

Input is the exact source text, command identity, receipt time and optional targeted task. Preparation adds nearby conversation history, later follow-ups, current task revisions, active holds, retrieved knowledge and current sharing availability. A persisted model request identity allows recovery to inspect the same attempt.

The model may retrieve more conversation or knowledge, then calls `interpret_input` with source spans and consequences. The store validates those spans, referenced task revisions and proposed knowledge. It commits the related changes together. Consequences can be quiet notes, tentative interpretations, replies, clarification, task creation or controls. One input can produce several consequences, but a quoted instruction does not become a new owner command merely because a model saw it.

Interrupted model calls and unusable interpretation output produce separate recorded attempts with a capped delay. A task revision conflict resets the prepared interpretation so the next attempt reads current task state. The captured source stays intact, and older task-change failures requeue on startup. Authentication and access failures remain visible for correction. Task execution is independent of serial conversation interpretation. A new conversation topic does not pause already requested work.

## Canonical knowledge

Canvas 03. Source: [protocol records](../../packages/protocol/src/knowledge.ts), [KnowledgeStore](../../apps/server/src/knowledge/store.ts), [content validation](../../apps/server/src/knowledge/content.ts), [experience](../../apps/server/src/knowledge/experience.ts).

| Record family | Important data | Purpose |
| --- | --- | --- |
| Source | Original content, owner/import/observation origin, external identity, time | Preserve the evidence independently of an interpretation. |
| Statement | Text, authority, scope, uncertainty, validity and evidence links | Express a contextual fact, instruction, preference or inference. |
| Relationship | Typed relation, participating records, scope and evidence | Connect shared knowledge without copying it into separate skills. |
| Experience | Task, observed attempts, summary and attribution | Connect available context and choices to actual outcomes and later judgments. |
| Group | Name, purpose and references to members | Retain a useful revisable combination, possibly an emerging ability. |
| Asset | Media identity, retained hash/bytes and source references | Keep documents, images and other original bytes inspectable. |

Stable `recordId` and exact `revisionId` have different roles. Revision writes require the expected base. A newer interpretation changes current understanding without rewriting the original source. Exact evidence links remain distinguishable from references to a current record. Shared provenance prevents repeated summaries from becoming independent corroboration.

Task completion captures an observation and an experience with unassessed attribution. This records what happened and which context was exposed. It does not award reinforcement to every exposed connection. Feedback must address the relevant choice and context; absence of feedback stays unknown.

## Retrieval and activation

Canvas 04. Source: [KnowledgeSearch](../../apps/server/src/knowledge/search.ts), [KnowledgeContext](../../apps/server/src/knowledge/activation.ts), [SemanticIndex](../../apps/server/src/knowledge/indexer.ts), [KnowledgeIndex](../../apps/server/src/knowledge/index-store.ts).

1. A query supplies text, task/application context and optional direct identities. Search synchronizes the lexical projection through a known memory sequence.
2. Eligibility excludes unavailable/deleted evidence and applies current revision, validity and explicit scope rules. Unknown or inferred scope still needs contextual interpretation.
3. Instructions/direct references receive a distinct path. Other candidates combine lexical and eligible semantic results, experience and bounded relationship expansion. Results retain reasons, provenance, qualifications, coverage and missing references.
4. The coordinator builds an offer for the current task revision, including prior selection and changed-evidence reviews. The acting model selects records or excludes required guidance with reasons, records gaps and reviews each offered change.
5. `KnowledgeContext` commits the activation, exact selections, purposes and review dispositions. Before consequential dispatch it rechecks current intent, selected revisions, new applicable guidance and pending changes.

A stale or unresolved activation does not authorize an external action. Work obtains fresh context or waits. A selected record is not a permanent instruction bundle. The separate assembler remains an evaluated alternative, not an extra default pass.

Meaning search uses a configured embedding generation. Exact source segments preserve offsets and hashes. Jobs retain identity before dispatch, then recheck source/generation eligibility before committing vectors and completion. A late vector cannot replace a changed source. Failed jobs stay visible instead of becoming an endless charged retry loop. Lexical search can remain useful while semantic coverage is incomplete.

## Task coordination and execution

Canvas 05. Source: [WorkCoordinator](../../apps/server/src/work/coordinator.ts), [WorkStore](../../apps/server/src/work/store.ts), [work protocol](../../packages/protocol/src/work.ts), [context handoff](../../apps/server/src/work/context.ts), [LocalTools](../../apps/server/src/work/tools.ts).

| Identity/state | What it means |
| --- | --- |
| Task ID and revision | Stable requested work and its current authorized goal/control state. |
| Intent | Run, pause or stop. It is not the same as execution status. |
| Status and continuation | Ready, running, waiting, recovering or terminal state, plus the saved next step. |
| Claim/generation | Which coordinator execution owns the current step. |
| Operation/effect key | One logical operation under the task, with request fingerprint and activation reference. |
| Attempt | An execution of that operation, with dispatch time, observed outcome, retry state and resource release. |
| Observation | Identified evidence of an attempt's result; it cannot silently rewrite an unrelated attempt. |

The coordinator claims eligible work, assembles current context, persists model attempts and receives proposals. It validates tool arguments, admits operations and claims resources. Immediately before dispatch, the store checks current task intent/revision and knowledge freshness. The adapter executes only after that committed check. Observation and continuation updates follow.

Interrupted or unusable model proposals retry the same task step without a fixed attempt limit. Each attempt has its own result and usage, and the retry schedule survives a server restart. Stop or Pause cancels the running step. Uncertain external tool effects remain subject to reconciliation.

Stop commits before cancellation. Late results may be retained but cannot resume stopped work. A process ending releases its process lifetime; it does not prove all outside effects were undone. After a crash, a dispatched operation without a known result becomes uncertain and requires reconciliation rather than blind replay.

`compact_task_context` is available in the normal tool menu. When the request approaches the known context window, the coordinator offers only this tool to obtain a shorter handoff. Earlier operation history remains durable and can be read again. The handoff does not replace canonical task intent, original sources or outcome evidence.

## Child tasks and toolkit programs

Canvas 06. Source: [delegation contracts](../../apps/server/src/work/delegation.ts), [ToolkitPrograms](../../apps/server/src/toolkit/programs.ts), [ToolkitStore](../../apps/server/src/toolkit/store.ts), [manifest validation](../../apps/server/src/toolkit/manifest.ts).

A child has its own goal, task identity, workspace and observations, linked to the parent. The parent can inspect, steer, await and read child-produced files. Dependencies and resource claims coordinate when work can proceed. The parent still owns the original requested outcome.

A toolkit manifest declares purpose, versioned state and action schemas. Registration retains exact program bytes and checks declared fixtures. Execution uses a selected release, validated input and expected state revision; its returned state/output must satisfy the contract before commit. App operational data stays in the toolkit store. Knowledge uses references and interpretations instead of copying an app database into memory.

The Apps view exposes schema-driven actions and optional retained custom views. Direct UI actions still enter task coordination. Restoring an older app version checks compatibility with current operational data; incompatible reversal is refused. A child successfully building an app is not proof that the parent used it or satisfied the owner.

## Source imports, documents and images

Canvas 07. Source: [SourceImporter](../../apps/server/src/knowledge/importer.ts), [import store](../../apps/server/src/knowledge/import-store.ts), [Discord adapter](../../apps/server/src/work/discord-import.ts), [documents](../../apps/server/src/work/documents.ts), [ImageInspector](../../apps/server/src/work/images.ts).

Import stages verified bytes before parsing. The stream keeps byte offset, ordinal, namespace and external source ID. Each committed batch retains records and progress together. Retry resumes from that cursor. A changed source under the same external identity creates a revision; equal text alone does not merge two occurrences.

Discord preparation retains export context and attachment availability before normal intake. PDF extraction produces source-linked page evidence and a continuation cursor. Empty extraction does not prove an empty page. Rendering creates an image asset; a separate enabled vision call interprets it. Images retain their original bytes, labels and resulting observation. No OCR or semantic correctness is implied by parsing alone.

Processing distinguishes retention, interpretation/review, lexical coverage and a particular embedding generation. This is why a complete import may still need requested digestion or indexing.

## Models and accounting

Canvas 08. Source: [ModelService](../../apps/server/src/models/service.ts), [request contracts](../../apps/server/src/models/request.ts), [OpenRouter](../../apps/server/src/models/openrouter.ts), [Codex proposal route](../../apps/server/src/codex/proposal.ts), [Zen](../../apps/server/src/models/zen.ts), [credentials](../../apps/server/src/models/credentials.ts).

The owner selects from an enabled roster and explicit provider routes. Configuration distinguishes free, paid and subscription access. ModelService validates request/capability requirements, records request identity, controls request lifetime, retains results and persists usage. Direct adapters return text/tool proposals; Ada retains tool authority. Codex uses a controlled app-server proposal path and is not represented as a raw subscription API.

The picker uses catalog and endpoint metadata for sourced scores and route-aware pricing. Live eligibility is separate. Free-route repricing/exhaustion preserves work without silently enabling a paid route. Embeddings have their own configuration and accounting. Reported, estimated, unknown monetary cost and subscription allowance remain distinct. Provider retries are additional accounted attempts. Saved keys use Windows DPAPI and are not returned to the renderer.

## Browser, screen and native actions

Canvas 09. Source: [BrowserTools](../../apps/server/src/work/browser.ts), [ScreenTools](../../apps/server/src/work/screen.ts), [SharedScreen](../../apps/server/src/work/shared-screen.ts), [desktop sharing](../../apps/desktop/src/screen-sharing.ts).

Browser sessions belong to tasks and use temporary isolated profiles. Observation returns current page/target identities, text or screenshots. Actions validate the observed target; a stale target requires another observation. Verified uploads and retained downloads bridge task files to the session. Owner handoff suspends Ada's browser actions without polling models, then continues the same live session or closes it on Stop.

Selected screen/window sharing keeps a local source available. An explicit task frame request has identity, timeout and cancellation. Only a requested frame becomes retained model evidence; idle sharing does not mean continuous remote observation. Source closure, desktop restart and Stop invalidate availability.

Native observation captures Windows geometry, timestamp and target scope. Native actions require a fresh matching observation before coordinate input. The helper belongs to the operation lifetime. These controls are distinct from merely sharing pixels. Mixed-DPI and other hardware acceptance remain external checks rather than inferred success.

## Checkpoints, restore and deletion

Canvas 10. Source: [Checkpoints](../../apps/server/src/checkpoints.ts), [CheckpointRestoration](../../apps/server/src/restore.ts), [KnowledgeDeletion](../../apps/server/src/knowledge/deletion.ts), [erasure cleanup](../../apps/server/src/knowledge/erasure.ts).

A checkpoint contains a consistent database snapshot, referenced managed assets and verification metadata. Retention and pinning manage local points. Restore previews differences and applies compatible older understanding as new revisions while preserving later sources, control intent, deletion markers and known effects. Model settings restoration is an explicit separate preview/apply action.

Deletion first computes the affected closure and a fingerprint. Execution verifies that reviewed scope, suspends affected runtime work, commits erasure/markers and retains cleanup obligations. Managed-file cleanup can retry. Retrieval, cached selections and late results cannot revive the erased interpretation. Remaining independent sources can support a fresh interpretation. Checkpoints containing deleted data are reported; outside exports and provider copies are outside live erasure.

## Self-change and engine handoff

Canvas 11. Source: [ChangeCandidates](../../apps/server/src/self-change/candidates.ts), [RuntimeHost](../../apps/server/src/self-change/host.ts), [EnginePackages](../../apps/server/src/self-change/engine-packages.ts), [EngineHost](../../apps/server/src/self-change/engine-host.ts), [handoff](../../apps/server/src/self-change/engine-handoff.ts), [SchemaMigrations](../../apps/server/src/self-change/schema-migrations.ts).

Preparation retains the intended benefit and criteria, creates separate baseline/candidate worktrees and evaluates observable outcomes with a retained evaluator. Earlier criteria and failures remain available. Staging seals exact bytes tied to that evaluated source. Changed criteria cannot silently qualify different code.

Compatible module switches retain the installed runtime and schema. Whole-engine switches stage Node, Electron, dependencies and launchers separately. A safe point drains affected work and creates a checkpoint. An external handoff worker waits for exclusive coordinator ownership, starts the target suspended and verifies readiness. The desktop saves its draft before adopting a different executable. Failure retains evidence and attempts compatible recovery.

When the schema differs, a fixed forward/reverse plan is evaluated on current checkpoint copies. Retained values, schema identities and both actual packaged runtimes are checked. Live migration occurs under exclusive ownership and commits its receipt with the changes. Reversal refuses data loss, including newer values created after upgrade. Structural preservation/startup checks do not replace evaluation of changed application behavior.
