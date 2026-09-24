# Execution persistence and recovery mechanisms

Research date: 2026-09-24. Addresses [Investigate execution persistence and recovery mechanisms](https://github.com/zF4ke/ada/issues/13). This report proposes mechanisms for Ada's own TypeScript harness. It does not select an existing harness, implement production code, or reduce the intended behavior to a demonstration milestone.

## Recommendation and evidence boundary

Use one local server as the owner of task transitions and dispatch. Keep authoritative current state, a transition journal, and pending operations in one transactional database. Separate persisted intent from processes that happen to be running. Electron clients observe and submit commands; they do not own task lifetimes. Workers perform model calls and tools outside database transactions.

SQLite is a suitable candidate for this local design, subject to binding selection and Windows fault tests. Full event sourcing and a durable workflow service remain alternatives if concrete requirements justify their cost. No source establishes that Ada can provide universal exactly-once external effects.

The proposals below are engineering judgments derived from the owner's requirements and the cited mechanisms. I reviewed primary documentation and the earlier harness and self-improvement reports. I did not run providers, benchmark storage, test process termination, or simulate recovery. The earlier harness report's suggestion to reuse pi or OpenCode is superseded by the owner's decision to build Ada's harness. Its mechanism observations remain useful background.

## Compare the persistence choices

| Choice | Consequence for Ada | Assessment |
| --- | --- | --- |
| Conversation files and in-memory task runners | Easy to inspect, but no atomic relationship between stop intent, tool dispatch, and restart state | Insufficient for the agreed continuity and concurrent work |
| Current state plus transactional journal and pending operations | Explicit state transitions, short transactions, direct queries, durable dispatch intent | Recommended design to validate |
| Full event sourcing | Reconstruct current state from all historical events, with versioned replay semantics | Possible, but not required merely to keep history |
| Temporal or another durable workflow service | Existing retry, history, scheduling, and worker infrastructure | Useful comparator; adoption would introduce an execution platform Ada currently does not need |

Microsoft's event-sourcing description makes the historical stream authoritative and derives current state by replay. It also describes schema evolution, projection lag, and event compatibility costs. Ada can retain an audit journal without making all task, knowledge, and application state dependent on replaying old event types. [Microsoft event sourcing](https://learn.microsoft.com/en-us/azure/architecture/patterns/event-sourcing)

Temporal reconstructs workflows by replaying commands against recorded history, with deterministic workflow constraints. This provides a concrete alternative to explicit saved task state. Its activity documentation still requires application-specific idempotency because an effect may succeed before its completion is reported. A larger runtime does not remove that boundary. [Temporal workflow execution](https://docs.temporal.io/workflow-execution), [Temporal activities](https://docs.temporal.io/activity-definition)

The recommendation does not imply that a scheduler is trivial. It concentrates the required correctness in a small set of transitions rather than distributing it across conversation handlers and tool wrappers.

## Proposed records and ownership

These are conceptual records, not final SQL tables or mandated classes.

| Record | What it preserves |
| --- | --- |
| Command | Stable client command ID, original input reference, interpretation, target task IDs, accepted revision, and result |
| Task | Objective, parent relationship, owner intent, current execution status, revision, selected model policy, continuation data, and next eligibility time |
| Transition | Ordered sequence, task revision, command or operation cause, old/new status, relevant references, timestamp, and schema version |
| Operation | Stable logical operation ID, tool/model identity, validated arguments reference, task revision, effect contract, dispatch status, and recorded outcome |
| Attempt | One actual dispatch, with worker generation, remote request ID where available, timing, observed results, cancellation, usage, and uncertainty |
| Pending delivery | Notification or worker request committed with the state change, awaiting delivery or reconciliation |
| Resource claim | Task ownership of a mutable resource, such as a checkout or computer-use session |

Keep the current task state and its transition entry in the same transaction. Current state is authoritative for scheduling. The journal explains changes and supports comparisons; it is not an unsupported promise that arbitrary old code can replay every event forever. Payloads may reference retained artifacts rather than duplicating them across records. Owner-requested deletion must be able to remove payload content without silently reviving it from a journal copy.

A command ID allows the server to acknowledge a retried client submission without creating another task. Local duplicate handling is distinct from remote idempotency. A transition's monotonic sequence supports reconnecting clients; time alone is not an ordering mechanism. On a sequence gap, a client reloads current state and then continues the stream.

Task intent and execution status are separate. Intent includes run, pause, or stop; status includes ready, executing, waiting, reconciling, succeeded, failed, or stopped. A stopped task can still have an operation whose remote outcome is unknown. That uncertainty must remain visible without turning the task back into running work.

## Commit, dispatch, observe

1. Receive a command and deduplicate its ID. Commit the message, task transition, and any pending notification together. Acknowledge durable acceptance only after success.
2. Choose eligible work. Revalidate task intent, task revision, worker generation, and required resource ownership. Commit the operation and its dispatch admission.
3. Make the provider or tool call outside the transaction. Persist observation records as required for recovery; token-by-token output need not create a durable write per token.
4. Commit the outcome and next task transition together. Recheck revision and intent before admitting another operation. A stale result remains evidence but does not silently decide the corrected task's next action.
5. Deliver committed notifications. Receivers deduplicate by stable delivery ID. After a crash, the pending records remain discoverable.

The transactional outbox pattern addresses the gap between changing database state and notifying another component. It can still deliver duplicates. Ada can use a table and its existing local dispatcher; it does not require a broker or a microservice system. Operation rows can carry dispatch-pending state rather than introducing a second redundant queue for every tool call. [AWS transactional outbox](https://docs.aws.amazon.com/prescriptive-guidance/latest/cloud-design-patterns/transactional-outbox.html)

Local database transactions cannot include arbitrary remote side effects. There is an unavoidable interval between admitted dispatch, network transmission, remote execution, and durable observation. The design records uncertainty at that boundary rather than inferring success or failure from a disconnected socket.

## Steering, stopping, and concurrency

An explicit stop first commits stop intent and invalidates permission for further dispatch under the previous task revision. The coordinator then cancels active calls and sends worker cancellation. No new dispatch admission for that task can occur after that committed stop. An operation admitted earlier may already be in flight or cross the external boundary concurrently with cancellation. The UI should distinguish stop requested from confirmed cessation and unresolved remote effects.

Corrections also carry revisions. The coordinator decides which current work is affected, records that interpretation, and invalidates pending operations based on superseded instructions. Before a consequential action, recheck relevant task and knowledge revisions. This prevents known stale work from dispatching; it does not guarantee that semantic relevance detection is infallible. Preserve missed corrections as failures for later evaluation.

Interruptible calls can stop immediately. Non-interruptible tools finish, fail, or require reconciliation. Do not declare cancellation merely because an abort signal was sent. The MCP cancellation specification explicitly treats cancellation as a notification, permits certain ignored cancellations, and describes races with completed responses. The adapter must record observed termination separately from requested termination. [MCP cancellation, version 2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/basic/utilities/cancellation)

Maintain one coordinator with exclusive local instance ownership and short database transactions. Child tasks use the same persisted task protocol. They do not recursively create untracked background processes. Parent stop should propagate to task-owned children; an independently owned task does not become cancellable merely because another task references it. Cross-task discoveries become messages and knowledge revisions, not direct mutation of another worker's private context.

Use resource claims for actual conflicts. Parallel read-only research needs no exclusive workspace. Two tasks editing the same checkout either use separate worktrees or sequence their writes. Claims should be acquired in a consistent order, with clear ownership and release on verified worker termination. A lease timeout alone is insufficient evidence that an old worker can no longer write. Stale generations must be rejected at Ada's action boundary, and native workers must be terminated or reconciled before the same uncontrolled resource is reassigned.

Git worktrees provide separate working trees sharing a repository; they do not isolate databases, external services, credentials, or shared build outputs. Ada must model those resources separately. Computer control of one desktop is an obvious exclusive resource; speculative model thinking need not hold that claim. [Git worktree](https://git-scm.com/docs/git-worktree)

Priority goes to owner interaction and steering without starving long tasks. A fair queue, bounded concurrent calls, and provider backoff control resource use. Those are scheduling decisions, not a new spending cap on triggered work. Avoid holding claims or database transactions while waiting for the owner unless the specific resource requires it.

## Crash recovery and uncertain effects

On restart, acquire exclusive server ownership, open the store, and reconcile nonterminal attempts. Respect persisted stop and pause intent before scheduling any continuation. Restore logical task progress, not a serialized JavaScript stack. A small external launcher can restart the server after a crash and suppress restart after explicit application shutdown. Restart backoff should expose a repeated crash instead of creating an endless hot loop. The launcher is ordinary replaceable code, not an immutable self-improvement boundary.

| Interrupted point or condition | Required handling |
| --- | --- |
| Command received but not durably accepted | Client retries with the same command ID |
| State and pending operation committed, dispatch not admitted | Re-evaluate eligibility, then dispatch if still wanted |
| Dispatch admitted, no reliable effect observation | Mark outcome uncertain and apply the tool-specific reconciliation contract |
| Outcome committed, response to client lost | Return recorded outcome and resume event delivery without redoing the operation |
| Stop committed, process crashes before cancellation | Restart honors stop, reconciles existing attempts, and does not continue the task |
| Result arrives after correction or stop | Keep result and actual effects in history; do not resurrect the superseded continuation |
| Database cannot commit due to disk failure or exhaustion | Stop admitting new work that needs durable accounting; do not present acceptance as saved |
| Old worker survives server restart | Fence Ada-mediated effects and establish process/resource ownership before reassignment |

Each tool contract should state whether it is observational, safely repeatable, remotely deduplicated, reconcilable, cancellable, or capable of compensation. These describe effect semantics, not new mandatory permission categories. Validate them for the adapter instead of trusting arbitrary server metadata. MCP supplies input/output schemas and tool annotations but warns that annotations from untrusted servers are untrusted. [MCP tools, version 2025-06-18](https://modelcontextprotocol.io/specification/2025-06-18/server/tools)

Keep one operation ID across retries of the same logical effect and distinct attempt IDs for actual transmissions. Reuse a remote idempotency key only when the remote service's contract supports that operation, payload, and retention period. Reconcile by remote operation ID or independent state observation where possible. Read-only does not mean cost-free or reproducible. A repeated search may change its answer; a repeated model call can incur cost and produce a different result.

If an effect cannot be observed or deduplicated, do not blindly replay it. The task remains recoverable as a goal, but the particular step needs a different way to establish state or a clearly communicated unresolved outcome. This is compatible with the owner's request to resume after crashes. Resumption must not manufacture certainty about what already happened.

## SQLite details that materially affect the choice

SQLite supports multiple readers and one writer. `BEGIN IMMEDIATE` can obtain the write transaction at the start or return busy. Keep transitions short, handle busy responses, and explicitly roll back failed batches. No model or network call belongs inside a write transaction. [SQLite transaction control](https://sqlite.org/lang_transaction.html)

WAL permits readers alongside a writer but requires same-host access, and long readers can obstruct checkpoint progress. Use an application-data directory outside the repository and its OneDrive synchronization. Copy completed backups for synchronization rather than sharing the live database. SQLite's WAL documentation records a corruption bug fixed in 3.51.3 and later, with backports in 3.44.6 and 3.50.7. Verify the actual SQLite engine bundled by the selected binding. [SQLite WAL](https://sqlite.org/wal.html)

For the promised preservation of acknowledged intent, begin with `synchronous=FULL` and measure latency. SQLite documents that WAL with `NORMAL` can lose committed transactions after power loss while retaining consistency. Process-crash tests and power-loss claims are different evidence. Storage hardware and operating-system behavior remain part of durability. [SQLite synchronous settings](https://sqlite.org/pragma.html#pragma_synchronous)

Use the supported online backup API for consistent database copies. Its snapshot guarantee covers the database, not arbitrary files beside it. Coordinate referenced immutable artifacts through a small manifest or copy them before marking a restore point complete. Reject incomplete restore points. Distinguish SQLite WAL checkpoints, which manage database files, from Ada restore points, which preserve an application version and compatible state. [SQLite backup API](https://sqlite.org/backup.html)

Binding, runtime version, asset strategy, and worker arrangement remain to be selected. A synchronous SQLite binding can run in a dedicated server worker to keep UI and command receipt responsive. Do not introduce database replicas or a distributed writer for an application currently running on one Windows machine.

## Windows processes and self-change

Node's child-process API supports asynchronous spawning and abort signals. Its Windows signal behavior forcefully terminates processes rather than providing POSIX graceful termination semantics. Use a cooperative IPC stop first when the worker supports it; treat forced termination as interruption requiring reconciliation. Hide helper consoles. [Node child processes](https://nodejs.org/api/child_process.html)

Windows Job Objects can group child processes, terminate the group, and use `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`. Breakaway rules and some process creation paths affect membership. Investigate a small Windows process-runner adapter or helper, then test grandchildren and crash cleanup. Do not infer process-tree control from having a PID or having sent `AbortSignal`. [Microsoft Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)

Self-change can build a candidate in an isolated checkout while current tasks continue. Activation needs a safe point defined by affected resources. For a coordinator or schema change, stop admitting affected operations, finish or account for in-flight effects, preserve a compatible restore point, and switch version through the launcher. Unaffected tasks need not be stopped for every tool update. Pin each operation to the adapter/runtime version that interprets it; never resume old continuation data under a new incompatible shape without migration.

Restoring a whole old database can erase later notes, explicit stops, and records of effects already performed. Recovery must preserve the current stopped-task and operation records before restore, then reconcile them with the restored state before scheduling. A small restore manifest can name these retained records and unresolved operations. Routine runtime rollback should retain compatible current data where possible. If compatibility demands a data restore, preserve later owner input for reconciliation; never silently discard it or replay remote effects. This is the main reason a code commit alone is an insufficient checkpoint.

All parts remain modifiable. A proposed change that materially alters agreed behavior, ownership of data, or recovery semantics should go back to the owner under the latest instruction to consult on drastic changes. Ordinary implementation corrections and experiments do not require a new approval ceremony.

## Model invocation and provider boundaries

Use a small registry of owner-enabled models, one default, task overrides, and the agreed editable helper/capability policy. Resolve a concrete adapter and model for each invocation and record why it was selected. Pin that resolution for the attempt. Do not change models halfway through assembling a streamed tool call.

The adapter should report supported content types, tool-call format, structured-output support, context constraints, cancellation behavior, usage availability, and provider request identity. Persist the selected context references, request configuration, returned tool calls, and results needed to explain an action. This is an operational trace, not a claim to expose private model reasoning. Retain provider-specific blocks where required, and reject unsupported conversions rather than silently dropping images or tool history.

OpenRouter documents direct API and client-SDK access separately from its agent SDK. Ada can use model transport without adopting its loop. Its model fallback and provider fallback are separate controls. Restrict model fallbacks to the enabled set, and configure provider routing explicitly when required. `require_parameters` prevents routing to endpoints that silently ignore unsupported request parameters. [OpenRouter quickstart](https://openrouter.ai/docs/quickstart), [model fallbacks](https://openrouter.ai/docs/guides/routing/model-fallbacks), [provider routing](https://openrouter.ai/docs/guides/routing/provider-selection)

Anthropic documents that client tools execute in the application, while server tools execute on the provider. An Ada-owned tool loop can therefore keep dispatch records for its client tools. Provider-hosted tools need a distinct observability contract because Ada does not own their execution boundary. [Anthropic tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview)

No subscription entitlement is assumed. Direct model transport, official delegated executors, and interactive subscriptions are different integration modes. Add a subscription-backed adapter only after verifying that exact supported interface and authentication path. A delegated executor that owns its own loop should be identified as such, not disguised as a plain completion adapter. The earlier access research must be rechecked at integration time.

Record actual usage where available and label estimates and unknown charges. SDK automatic retries must be configured or exposed to avoid unrecorded duplicate attempts. A transport timeout is not evidence that a provider incurred no cost. Capability errors should lead to an eligible fallback under the owner's policy or an explicit blocker, not an undisclosed model switch.

## Simulations that would change the design

Use deterministic simulated providers, tools, clock, and scheduler first to explore fault orderings. Then run focused real Windows and provider tests because a simulator can validate its own assumptions while missing actual platform behavior. Recorded model outputs permit reproducible orchestration replays; fresh model runs separately evaluate interpretation quality.

| Scenario | Evidence and failure criterion |
| --- | --- |
| Crash at every boundary around acceptance, dispatch, effect, and observation | No acknowledged command disappears; every ambiguous effect stays represented; repeated external effects occur only under a verified retry contract |
| Stop races with task dispatch and child creation | No dispatch admission after the durable stop; late observations never restart work; existing effects accounted for |
| Corrections arrive during context assembly and tool execution | Superseded pending actions rejected; completed effects retained; unrelated work remains live |
| Reconnect floods duplicate commands and events | One logical command effect per ID, ordered recovery, stable drafts and task views |
| Worker hangs or spawns grandchildren, then coordinator crashes | Verified process ownership and cleanup before conflicting work resumes |
| Multiple tasks edit shared and isolated workspaces | No lost edits; conflicts explained; no accidental isolation claim about shared external resources |
| Simulated months of notes, tasks, corrections, retries, and restarts | Track queue age, starvation, journal/index growth, restore time, context freshness, duplicate work, and unresolved effects |
| Disk fills during stop, result commit, or backup | No false saved acknowledgment; incomplete backup rejected; admission stops where accounting cannot persist |
| Candidate changes schema or operation format while tasks are active | Compatible continuation or explicit migration; stopped work stays stopped after rollback; later owner notes survive |
| Model fails halfway through a tool call or changes capability | No partial tool arguments execute; fallback identity, extra cost, and lost state are explicit |

Long simulated horizons should vary task arrival bursts, provider outages, clock jumps, delayed feedback, and unrelated user input. Compare alternative scheduler/persistence designs on the same traces. Record seeds and minimize failing traces into understandable examples. Fast simulation does not prove real multiday reliability; selected soak tests should validate timers, process lifetime, storage growth, and reconnection on Windows.

Do not use a single aggregate score to hide stop violations or lost owner input behind task throughput. The owner need not inspect connections or logs during normal use. Diagnostics exist so a failure can be explained and corrected without making monitoring the user's job.

## Questions left for architecture and implementation

Select a supported TypeScript runtime and SQLite binding after examining packaging and actual engine versions. Define the precise cross-module revision check between memory selection and dispatch. Specify worker protocol and Windows process cleanup. Define restore-point inclusion and retention without building a general distributed backup platform. Verify each selected provider's cancellation, retry, and history conversion behavior using authorized access. These are technical choices the owner has delegated, unless the evidence forces a drastic change to agreed behavior.
