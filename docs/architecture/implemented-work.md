# Implemented task execution

This describes the current implementation for #21. [Conversation interpretation](implemented-conversation.md) connects new input to task commands, and [knowledge activation](implemented-retrieval.md) connects selected evidence to dispatch. Subscription adapters and full recovery remain open work.

## One task from request to result

1. An authenticated task command names a goal, a configured model, and a stable command identity. `WorkStore` commits its task, transition, delivery obligation, and conversation event in one SQLite transaction. Repeating the command returns the original receipt.
2. `WorkCoordinator` claims an eligible task. Run intent, dependencies, control holds, and unresolved earlier attempts determine eligibility. Four tasks may execute concurrently. This is a concurrency setting, not a token or task-effort limit.
3. The coordinator saves a step identity and context before asking the model for work. The model receives the current goal and committed tool results. It can propose local file operations, a shell command, or completion. The transport cannot execute those proposals.
4. Each proposed operation has an identity, task revision, worker generation, request, and attempt. Admission checks current intent and ownership. Multiple readers may share a path; a writer excludes overlapping paths. Arbitrary shell work claims the local resource scope because its mutations cannot be inferred reliably from its text.
5. The file adapter checks workspace paths, rejects junction traversal and Windows path aliases, compares the last observed content hash, stages a write, and reads back the saved bytes. The process adapter starts a Windows helper and waits for another admission check before resuming its prepared child.
6. Tool observations commit independently of the model's next decision. A late observation remains available, but cannot advance a corrected or stopped task. Completion verifies the declared file references and requires observed supporting operations after file or shell work. Whether those checks establish the intended outcome remains a model judgment to evaluate in the behavioral suite.
7. The next task transition and its client event commit together. The desktop receives task and input events through one ordered replay stream. A snapshot includes both, so reconnecting cannot lose task status between snapshot and subscription.

## Stop, pause, and continuation

Task intent and status are separate. Stop intent can coexist with a recovering status while the last process exits. Stop propagates to task-owned descendants, not independent prerequisites. Completed tasks cannot be reopened implicitly.

Explicit Stop targets the named task even if a progress revision crossed the click. Other controls and steering require the expected revision. This refinement prevents ordinary progress from rejecting a Stop control. New operations and continuations always require their exact current claim. Receiving an old acknowledged Pause command again does not cancel a later explicit resume.

Desktop controls enter the durable local outbox before dispatch. A pending control is shown as pending until the server accepts it. Stop controls take priority over further queued input delivery. A saved input's dismiss control still changes only local presentation.

A pause preserves committed context. Resuming a cancelled model call creates a new accounted call. It does not pretend that the cancelled response completed. Unknown tool effects keep the task in recovery. The coordinator never assumes that a missing observation means an operation did not run.

Waiting for a resource rechecks the conflict in the same transaction that records the wait, so a release cannot pass between those steps and leave the task asleep. Parent completion waits for owned children without repeatedly scheduling the parent. Dependency cycle checks include these ownership waits. Once a continuation resumes, it discards the old wait reason so unrelated work cannot revive a later exhausted model call.

## Windows process ownership

`AdaJob.cs` is a small x64 .NET Framework helper compiled during the build and included in the portable package. It uses Windows 10+ job-list process attributes to assign its child to a job during creation. The child starts suspended. Only its standard streams are inherited; the job and control handles are not.

After Ada rechecks admission, the helper resumes the child. Cancellation or loss of the server's control pipe terminates the job. The helper reports cleanup only after querying zero active processes. Root-process exit alone does not release ownership. Output is drained concurrently even after the retained-output limit is reached.

This controls the owned process tree. It is not a filesystem or network sandbox. Work delegated to an existing service, browser, remote host, or other external process requires a separate adapter and reconciliation contract. A shell working directory cannot establish those guarantees. The [Windows ownership research](../research/windows-process-ownership.md) gives the API sources and additional crash cases.

## Retries and accounting

One OpenRouter invocation is one recorded model attempt. Eligible transient failures receive at most three total attempts for the logical operation, with exponential delay, jitter, and provider retry guidance. Authentication failures, unavailable credits, and unqualified quota failures remain waiting. The coordinator checks current intent again before every retry. Stopping during backoff cancels the delay.

Each attempt retains its own output and known usage. No transport retry hides another inference call. Retry exhaustion preserves the task and its reason for waiting. Model-service shutdown also cancels requests still checking their route, preventing a delayed admission from starting after shutdown.

## Persistence and recovery limits

Migration 3 adds task commands, dependencies, transitions, control holds, operations, attempts, observations, resource claims, and pending delivery. It extends the existing client-event table while preserving its input event sequence numbers. The private SQLite worker owns all transactions. No transaction waits for a model, filesystem operation, or process.

On restart, unresolved attempts become uncertain and claims remain held until the owned helper proves release. Already recorded model outcomes can resolve their corresponding work attempts. A terminal operation can be reused only by its saved step identity; steering discards that continuation. Native job reopening, managed shell sessions and evaluated engine handoff are implemented. A stopped task settles after proven cleanup while its unknown external outcome stays in history. Uncertain external effects still require reconciliation before resumption. [Session ownership](../research/managed-shell-sessions-2026-10-09.md) and [recovery](../guide/recovery.md) describe these contracts.

Knowledge checks supplement task-revision checks at operation admission and final dispatch. A memory change returns unexecuted proposals for reconsideration while retaining recorded outcomes from earlier steps. Deleted context offers can be replaced on Continue. Shell and file operations use managed task workspaces. Computer use, browser tools, toolkit applications and child tasks have separate implemented adapters and authority contracts; a shell workspace does not contain their effects. [Capabilities](../guide/capabilities.md) and the [component reference](components.md) describe their behavior and limits.

## Evidence

Tests exercise real SQLite transactions, an actual model-to-artifact pipeline through a scripted model, separate retry attempts, stop during backoff, stale results, dependent and owned tasks, duplicate controls, conflicting paths, parallel readers, native descendant cleanup, argument quoting, Unicode, and bounded output draining. All model responses in these tests are fixtures. They establish execution behavior, not live model quality.

The packaged Windows check exercises task status, Stop, Continue, and renderer reload through the actual client/server connection. The account is deliberately unconfigured in that test, so no real inference or paid operation runs.
