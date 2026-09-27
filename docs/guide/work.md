# Tasks and coordination

[Guide index](../../README.md) · [Task pipeline](../architecture/system-map.md#conversation-and-work)

A task is durable work toward an outcome. It can continue while you discuss another subject or hide the desktop. Conversation interpretation creates or changes tasks; it does not perform their external actions.

## Start, inspect and steer

Make an explicit request with an outcome and constraints. In **Tasks**, inspect progress, retained observations and selected context. You can target a task from the interface, then send a correction through the shared composer.

| Action | Meaning |
| --- | --- |
| Pause | Preserve work and stop scheduling until resumed |
| Stop | Commit durable stop intent and cancel active execution |
| Resume / Continue | Explicitly permit eligible work to proceed |
| Steer | Replace the goal with a complete corrected goal, preserving unchanged constraints |
| Open browser | Open the task's temporary browser when owner interaction is needed |
| Pin a supported item | Keep an artifact or application in its own working window |

A task waiting for a browser handoff or child task does not keep making model calls just to poll. Failed or uncertain actions remain visible. "Completed" means Ada reports the requested result with observed evidence, not that the owner approved every design choice. If the result was not achieved, Ada can finish with a blocked outcome and retain the reason under a failed task status.

The Tasks icon shows how many top-level tasks remain open, including paused tasks. When one completes or reports a blocker, Ada shows its saved result in chat and Windows shows a notification. Opening the notification takes you to Tasks. Finished tasks found during Ada's first startup snapshot do not produce old notifications.

Selected evidence shows the current task activation. Excluded evidence lists reasons for leaving offered records out of that activation, with a count and batches of reasons. It is not a growing list of every exclusion across all past tasks. Retained decisions remain available for review, and a large set of applicable guidance can still make one activation costly to inspect.

If a model call drops or returns no usable tool proposal, Ada keeps retrying that task step with a capped delay. The attempts survive a server restart and are recorded separately, so another try can use more tokens or incur another charge. Stop and Pause interrupt the retry loop. External actions with uncertain outcomes still require reconciliation; Ada does not repeat them blindly.

## The execution loop

1. Claim the current task revision and prepare applicable context.
2. Ask the explicitly enabled model for the next proposal.
3. Validate the proposal, current owner intent, context freshness and resource claims.
4. Record an attempt before dispatching through its adapter.
5. Retain the observed result and accounting.
6. Continue, wait, ask, fail or finish from that evidence.

A proposal is not an executed action. A successful process exit alone is not verification of the requested outcome. Ada can read the produced file, inspect a page or run an application check before completing work.

## Multiple tasks and child work

Independent tasks can proceed together. Conflicting resources, such as the same file path or browser session, prevent unsafe concurrent dispatch. A resource stays owned until cleanup is known to have completed.

A parent can delegate a bounded goal to a child, wait without model polling and inspect the child's artifact. Child completion does not automatically finish the parent. The parent integrates and verifies it. Stop propagates to owned descendants, not unrelated independent prerequisites. Cyclic dependencies are rejected.

This also supports "build what you need, then use it." If a capability is missing, Ada can develop a toolkit application as child work and then resume the original task with the verified capability.

## Context over long work

Ada retains task observations independently of the model window. It can page earlier history and create a durable handoff when context pressure requires it. Native provider reasoning is not converted into ordinary evidence. A route change reconstructs usable context from canonical records and completed tool results.

New guidance can require a fresh context review before dispatch. Late model output cannot overrule a committed Stop or a newer task revision.

## Interrupted effects

Some failures prove an action never began. Others leave its external result unknown. Ada does not blindly repeat a potentially completed effect. Adapter evidence, retained observations and resource cleanup determine what can continue. A checkpoint cannot unsend a message or undo another program's action.

The native process adapter owns the launched process tree with a Windows job. A shell parent exiting does not release its still-running children. Cancellation and reconciliation apply to that owned tree, not arbitrary processes found by name.

## Questions during work

A task can call `ask_owner` when a missing answer prevents progress. Ada shows the question in chat, sends a notification and keeps the task waiting without polling the model. Questions support free text, one choice or several choices. Choice questions always accept a written answer too. Send answer saves locally and resumes that task directly, preserving its goal and working context. Reconnection retries the same answer identity. Answer in chat opens the form from the task view. A failed task result remains distinct from a question awaiting an answer.

Self-change candidates have an `ada/change-<id>` Git branch based on the recorded source commit. Staging a passing candidate commits the evaluated changes. This history stays in the source repository for later inspection and diffs. Runtime adoption does not merge that branch into development or automatically incorporate future development commits.
