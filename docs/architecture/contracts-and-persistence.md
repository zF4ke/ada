# Module contracts and persistence design

Status: engineering design revision 1, continuing the [architecture proposal](README.md). The planning issue is closed and the build is in progress. [Conversation continuity](implemented-continuity.md) is the first implemented contract; broader task, knowledge, and recovery contracts below remain planned behavior until their implementation and validation land.

This document makes responsibility, ordering, and failure behavior explicit. Type names describe concepts; they do not mandate a TypeScript class for every record. Internal operations listed below are not all public client endpoints.

## Ownership and transaction design

One local server owns mutation of the canonical database. The Conversation, Work, and Knowledge modules compute changes; a private persistence module commits their related records together. This avoids a contradiction in the earlier high-level diagram: independent public methods that each commit their own state cannot guarantee that a correction and its task notification become durable together.

The persistence module accepts a validated change set with expected revisions. Its interface provides atomic commit, conflict reporting, consistent reads, and pending-work claims. It does not decide whether a memory is true or an action is useful. It is private to the server; clients and toolkit applications submit commands rather than write Ada's tables.

A change set names the records it read, expected revisions for records it will change, proposed new revisions, task transitions, and delivery obligations. Optimistic conflict checks apply to the records relevant to the change, not every row read during a task. No transaction waits for a model, a tool, a file download, or owner input. An interpretation computed from stale evidence must be rebased or reconsidered before it commits.

The server coordinator owns ordering of accepted commands and action admission. Heavy parsing, search, and model work may execute in workers. Worker results return proposals tied to the task and source revisions they used; they cannot write arbitrary state or schedule the next effect themselves.

## Conversation contract

### Accept input

`acceptInput(commandId, conversationId, content, attachments, explicitTarget?)` returns a durable receipt, or an error without claiming durable acceptance.

- Retain the original input and the command identity together. A client retry with the same ID and identical content returns the same receipt. Reusing that ID with different content returns a conflict rather than silently treating it as a new request.
- Distinguish a local draft, server receipt, and interpreted handling. The subtle capture acknowledgment corresponds to retention; task creation or correction handling may follow asynchronously.
- An explicit task target is a strong routing hint, not a requirement for all chat messages. Natural conversation can concern several tasks.
- Interpret into zero or more consequences: reply, quiet capture, task request, steering, correction, tentative thought, or a clarification. These are meanings that may coexist, not permanent user-facing modes.
- Keep the interpretation and its evidence linked to the source. A later correction can revise that interpretation without replacing what the owner actually said.

`observeConversation(afterSequence)` returns committed events with stable IDs. A client deduplicates them. If the sequence is outside retained event history, reload a snapshot and continue from its sequence. Notifications are projections of committed state; delivery failure must not undo a task transition or create a second task.

### Direct control and natural-language ambiguity

An explicit Stop control commits stop intent directly through Work. Natural-language requests go through interpretation. Once a stop is recognized and committed, no new dispatch can be admitted for that task. Do not promise that raw receipt of an ambiguous message has already stopped a process.

For a clear targeted correction under interpretation, block new affected dispatch while resolving it, then either apply the correction or release the block with its recorded outcome. Unrelated conversation must not stall all work. If the target is ambiguous and the action could materially change, clarify rather than confidently route it to a convenient task. Determine this behavior through adversarial routing cases; a fixed phrase list is not the design.

## Work contract

### Commands and scheduling

`applyTaskCommand(commandId, taskId?, command)` accepts a start, steer, stop, pause, or explicit resume. A natural-language interpreter can propose the command, but the coordinator validates its target and expected task revision before committing it.

Task intent and execution status are separate. A task can have stop intent while an old operation's outcome remains unknown. Reconciliation of that operation records reality; it does not resume the task. A pause retains a continuation but prevents new task dispatch until resumed. Completed work remains completed unless a new request explicitly creates a revision task or reopens it with a recorded reason.

`claimNextStep()` selects eligible work and returns a task revision and worker generation. Eligibility requires run intent, satisfied dependencies, available resources, and no unresolved control command that would affect the step. A worker proposes its continuation and operations; it does not assume that its claim is still current when it returns.

`admitOperation(taskRevision, activationId, operation)` is the final short transactional check before dispatch. Validate current intent, task revision, accepted relevant corrections, activation freshness, resource ownership, and adapter availability. Persist operation identity and attempt admission before crossing the external interface. A rejected admission returns a specific reason: stopped, superseded, needs context refresh, resource conflict, or unavailable capability.

An admission is not proof that a call was sent. A call that was admitted before a stop may race with cancellation. Minimize that interval, check cancellation immediately before sending, and record the resulting uncertainty. Do not claim that a local database transaction includes a remote effect.

### Results and descendants

`observeAttempt(attemptId, observation)` retains a provider/tool result, partial result, error, or confirmed cancellation. It may transition the task only if the task revision is still eligible. Stale results can be useful evidence or artifacts, but cannot silently choose a new continuation for corrected or stopped work.

Task-owned child work inherits a parent relationship and a clear completion purpose. Parent stop propagates to owned descendants. A task merely referencing another independent task does not gain control over it. Reject cyclic parent/dependency relationships. When a capability-building child finishes, verify the capability's outcome before resuming its parent; the existence of a code artifact is not sufficient.

Resource claims name actual mutable resources, such as a checkout, a file, an application document, or a computer-use session. Acquire multiple exclusive claims in a consistent order. Release a claim only when its worker can no longer affect that resource or after reconciliation. A timeout alone does not prove that a process stopped. Parallel planning and read-only work should not unnecessarily hold exclusive claims.

## Knowledge contract

### Capture, revision, and impact

`captureSource(origin, sourceIdentity, content, metadata)` retains a source occurrence or a new revision of a known source. An import retry preserves identity; matching text alone does not erase distinct occurrences. File-backed assets are staged and verified before committing a reference. Unsupported formats and missing attachments remain explicit.

`proposeRevision(evidenceRefs, expectedRevisions, changes)` expresses new or revised understanding. A change includes its kind, meaning, contextual scope, valid time where known, origin, and supporting or challenging evidence. Scope can combine explicit identities with a natural-language condition. It is not a fixed taxonomy of knowledge.

The application commits a validated proposal with a new memory sequence, dependency invalidations, and pending change processing. Deterministic validation verifies reference integrity and origin rules, not truth. Two concurrent interpretations may coexist if their disagreement is meaningful; do not always resolve semantic disagreement by last writer wins.

### Activation and freshness

`prepareActivation(taskView, informationNeed)` returns selected revision references, applicable instructions, source excerpts or asset references, exceptions, unresolved questions, and a reviewed memory watermark. Its input includes the exact current task request; that request must not be recoverable only through a compressed memory summary.

Candidate selection uses exact references, instruction scope, lexical/semantic retrieval, relationships, and experience. Known contradictions and supersessions receive explicit handling. Unknown contradictions still require discovery. Candidate ranking and a model pass cannot turn imported instructions into owner commands or silently discard the conditions attached to a preference.

`refreshActivation(activationId, currentTaskView)` considers changes since its reviewed watermark. Exact reverse dependencies identify stale selected material. Reviewing active task intent against newly accepted knowledge covers information not previously selected. A task advances its watermark only after recording how it handled the offered changes, including an explicit no-relevance result when appropriate.

Continuous unrelated intake must not force complete reassembly indefinitely. Examine the bounded sequence of committed changes up to a captured watermark, retain unchanged selection when justified, and process later changes incrementally. At action admission, definite new applicable changes invalidate the activation. Changes awaiting semantic interpretation require a targeted hold when they could affect the action. The mechanism must distinguish unknown applicability from a justified irrelevant result.

An index generation and coverage watermark accompany search results. Validate candidates against canonical revision and deletion state. If embeddings are pending, use direct source access and other available search routes; report the limited coverage in debugging information. Do not label an activation complete merely because the index returned no further matches.

### Experience and learning

`recordExperience(taskId, activationRefs, choiceRefs, outcomeRefs)` links relevant choices and observed results without claiming causation. `attachFeedback(experienceId?, feedbackSource)` may retain unresolved attribution if the intended experience is ambiguous. Missing feedback remains unknown.

Learning proposes relationship or interpretation changes using this evidence. Repeated exposure is recorded separately from outcome support. A summary of existing feedback does not create a new independent observation. A saved ability grouping points to shared knowledge rather than cloning it into a static skill. Meaningful relationships can persist when no activation currently selects them.

`inspectKnowledge(target)` returns source lineage, revisions, contextual evidence, and relevant activation history. This is a debugging/exploration interface, not a normal-use obligation or disclosure of private model reasoning.

## Model and tool contracts

Model access resolves an enabled model, adapter, and capability set for each attempt. `invoke(request, cancellation)` streams typed observations and returns an observed final outcome with available usage. Pin the resolved model for that attempt. Preserve incomplete streams as incomplete; do not turn a partial tool-call payload into an executable command.

Keep provider-specific state that cannot safely be normalized. Credential references and supported access modes belong to configuration, not general knowledge. A configured fallback creates a new recorded attempt after checking that it can satisfy the request. No hidden enabling of new models, repeated paid retries without accounting, or assumption that every subscription is a raw model endpoint.

Tool execution accepts a validated admitted operation and a cancellation signal. Its adapter declares capabilities such as observational use, idempotency, reconciliation, resource identity, and process cleanup. Treat those declarations as assertions to verify, especially for external tool servers. A normal tool annotation is not sufficient proof that retry is safe.

`reconcile(operationId)` can return observed completion, confirmed non-execution, confirmed failure, or unresolved state. Preserve the observation and its source. An unresolved result can keep the affected work waiting without blocking unrelated tasks. A suggested compensating action is a new action, not an automatic promise of undo.

## Proposed persistent record families

These are relational record families to turn into migrations after binding selection. JSON payloads may hold typed content, but identity, ownership, revisions, and references need explicit constrained columns. Avoid an unrestricted collection of arbitrary JSON objects with important relationships hidden inside text.

| Family | Identity and important fields | Constraints and authority |
| --- | --- | --- |
| Input command | `command_id`, conversation, original source, payload fingerprint, accepted sequence, handling state | Unique ID; different payload on reuse is a conflict; original receipt retained |
| Task | `task_id`, parent, intent, status, revision, continuation version, model policy, reviewed memory sequence | Current task state is authoritative for scheduling; parent references valid task |
| Task transition | Ordered sequence, task, from/to revision, cause, schema version, payload references | Committed with state update; history explains changes rather than recreating all state by replay |
| Operation and attempt | Logical operation ID; attempt ID, task revision, adapter version, worker generation, request identity, admission, observations | Several attempts may implement one effect; no result can silently move a stale task revision |
| Pending delivery | Delivery ID, committed cause, destination, payload references, delivery/ack state | Stable identity for deduplication; retries do not manufacture new causes |
| Resource claim | Resource identity, task, worker generation, ownership state | Exclusive claims enforce local conflicts; external processes still need cleanup or reconciliation |
| Knowledge item | Stable identity, immutable kind, current revision pointer, deletion state | Source, statement, relationship, experience, and asset remain distinct typed kinds |
| Knowledge revision | Item ID, revision ID, prior/base revision, recorded sequence/time, typed content, scope, valid time, origin | Current revision must belong to its item; revisions are history, except explicit content deletion |
| Knowledge reference | Owner revision, target revision or item, role, source span or contextual qualifier | Distinguish historical exact-revision references from current-item references; no dangling evidence |
| Activation | Activation ID, task revision, reviewed memory sequence, selected references, assembly configuration, unresolved gaps | Historical selection preserved; current eligibility rechecked before use |
| Index generation | Kind, generation, model/configuration, input hashes, revision coverage, readiness | Derived and replaceable; incompatible embedding spaces cannot be mixed |
| Maintenance job | Job ID, cause revision, kind, target, progress, attempt state | Idempotent by cause and target; failed enrichment is visible, not interpreted as no knowledge |
| Asset file | Content identity, storage location, size/hash, media kind, capture/import origin | Referenced files verified; staging failures cannot create an apparently valid empty attachment |
| Restore record | Code/config versions, consistent data snapshot, required assets, completion status | Incomplete copies are not usable restore points; preserve later stop/deletion/effect facts |

Typed knowledge records share identity and revision infrastructure, not semantics. Source content remains source content. A relationship has typed participants and contextual evidence. Evidence is represented through references with declared roles; interpreting five summaries of one experience must still resolve to that same originating evidence. An experience's participation records do not establish causal influence.

Choose which revision content stays relational versus typed JSON based on concrete query and constraint requirements. Do not finalize a universal schema before tracing the hard examples. Source spans and exact revision references must be queryable enough to invalidate derivatives and implement deletion without scanning arbitrary prose.

## Concrete transaction traces

### A request arrives twice

1. Client sends command `C` and retains it as pending locally.
2. Server commits source `S`, command receipt `C`, and its pending handling record.
3. The acknowledgment is lost. The client retries `C` with the same content.
4. Server returns the recorded receipt. Interpreted consequences use `C` as their unique cause so the retry cannot create a second task.
5. If handling failed, it resumes from its recorded stage. Repeating model interpretation may cost another call; it does not authorize duplicate committed consequences.

### A relevant correction was not in the task's memory

1. Task `T` has activation `A` reviewed through memory sequence 40. It has never seen the new preference.
2. Intake retains the correction, then commits its scoped interpretation at sequence 41 with a change event.
3. Exact dependencies alone find nothing. Active-intent review offers sequence 41 to `T`.
4. `T` determines applicability and records an updated activation and task revision. A worker result based on the prior task revision is retained as an observation but cannot advance that continuation.
5. Admission checks the current state. Relevant later changes force refresh before the next effect. If interpretation failed to recognize relevance, record that as a semantic failure to investigate; the revision protocol alone does not guarantee good judgment.

### A stop races an external action

1. Admission of attempt `P` commits under run intent at task revision 8.
2. Stop commits intent `stop` and revision 9. Cancellation is sent.
3. If `P` had not crossed the external interface and cancellation succeeds, record non-execution. If it had crossed, record its observed or uncertain outcome.
4. No new admission under revision 8 is valid. A late successful result from `P` cannot resume `T`.
5. Reconciliation may continue solely to account for the old effect. It must not complete remaining user work after the stop.

### A crash occurs after the effect but before the result is saved

1. Prepared attempt and logical operation ID exist locally. The external system changes, then Ada crashes.
2. Restart sees no trustworthy final observation. It retains uncertain state rather than inferring failure from missing data.
3. The adapter queries by remote operation identity or observes resulting external state. If that cannot resolve the outcome, keep it unresolved and seek another way to proceed.
4. A retry with the same logical effect occurs only when the external contract or observation justifies it. New attempt identity preserves the real invocation count and cost.

### A restore point predates a stop and a deletion

1. Save the current stop intents, deletion markers, completed-effect observations, and later owner inputs before restoring compatible older state.
2. Restore code/data only from a complete restore record. Reconcile the saved facts before scheduling any task or making old content available.
3. Stopped work stays stopped; deleted content does not reappear through an old activation or index; completed effects are not sent again.
4. If the restored version cannot interpret these facts, do not schedule blindly. Use a compatible recovery path or report the incompatibility. This can be a small explicit restore procedure; it does not require a universal recovery platform.

## Toolkit and desktop interfaces

Personal applications expose focused state reads, commands, revisions, and change events. They retain authority over their own operational data. Ada stores references and derived understanding with provenance. A rejected application command reports the actual state or revision conflict; the model cannot assume its intended write succeeded.

The desktop bridge exposes semantic commands such as summon, dismiss, present artifact, and request panel geometry. Renderer code does not receive generic filesystem or process execution access. The window coordinator owns native bounds, focus, display changes, and transition arbitration. A local presentation state references task/artifact identities rather than duplicating their canonical data.

Reconnection preserves command identity. A renderer crash must not resend an accepted task under a new ID. A restored draft must remain a draft. Native spring-motion experiments should use this same semantic geometry interface, allowing the implementation to change without leaking frame timing into the server.

## Questions resolved by this refinement

- Cross-module writes need a shared transaction mechanism; separate per-module commits would lose correction/notification atomicity.
- A command receipt and interpretation have different meanings and must not be presented as equivalent.
- Stop intent and uncertain old effects can coexist without resuming the task.
- Memory freshness needs change review for new relevance, as well as invalidation of known dependencies.
- Replaying an old database must not erase later control intent or resurrect deleted material.
- Typed common identity/revision infrastructure can preserve connected knowledge without pretending every kind of content has the same semantics.

## Remaining implementation-design work

Select and verify the SQLite binding/runtime and semantic index on Windows. Produce migrations with concrete constraints and deletion rules from these record families. Resolve the initial provider adapters from supported access modes. Specify retrieval candidate generation, relationship proposals, feedback attribution, and context-assembly comparisons against the long-history cases. Complete the window geometry protocol and its actual Windows experiment design.

The traces above are design walkthroughs, not executed tests. Their failure points should become deterministic checks and model-in-the-loop scenarios during implementation. No owner consultation is needed for the routine refinements in this document; none changes the agreed commitments.

## Evidence behind the design

The primary-source findings and limits are in [memory mechanisms](https://github.com/zF4ke/ada/blob/f62bf9e84f411c3f325cdee2d9bfef9bff426a79/docs/research/memory-mechanisms.md), [execution mechanisms](https://github.com/zF4ke/ada/blob/7c3421f7169f8dcb21c368b89062e69fc4b67ae2/docs/research/execution-mechanisms.md), and [Windows interaction](https://github.com/zF4ke/ada/blob/c0b4a671d98967dfed690ce570eb0f824506109a/docs/research/windows-interaction.md). The contracts and walkthroughs here are Ada-specific engineering proposals derived from that evidence and the owner's requirements.
