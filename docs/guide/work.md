# Tasks and coordination

Native Codex tasks keep optional evidence previews bounded while Codex manages compaction of its own accumulated thread. Ada's preview target does not force a new provider thread. Actual context pressure or a rejected input can still request a durable task handoff. Other routes keep Ada's working-history handoff policy.

[Guide index](../README.md) | [Task pipeline](../architecture/system-map.md#conversation-and-work)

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

Before recording completion, Ada resolves newer pending owner input that could steer the task. The existing finish receipt is retained while it waits, so this check does not make another model call or repeat the finish operation. A later correction still invalidates stale work through normal revision checks.

After completion, Ada can read more evidence before answering the original question. If it finds a concrete unfinished part of the authorized request, it can start linked follow-on work while preserving the completed task and result. This is a model decision based on the original request and retained findings, not an automatic second review of every task. Owner corrections, deletion, pauses, cancellation and newer-input checks still apply.

The Tasks icon shows how many top-level tasks remain open, including paused tasks. When one completes or reports a blocker, Ada shows its saved result in chat and Windows shows a notification. Opening the notification takes you to Tasks. Finished tasks found during Ada's first startup snapshot do not produce old notifications.

Selected evidence shows the current task activation. Excluded evidence lists reasons for leaving offered records out of that activation, with a count and batches of reasons. It is not a growing list of every exclusion across all past tasks. Retained decisions remain available for review, and a large set of applicable guidance can still make one activation costly to inspect.

Choose **Open task thread** to read the task's recorded activity, rather than only its latest status. The reader shows model commentary, available thinking, tool requests, observed results, retries and failures. Thinking is the text the provider supplied, so an older attempt may have none. Expand **Tool calls** or **Tool details** for the retained request and result, with **Read more** for long fields. It does not display hidden provider reasoning or duplicate entire model prompts.

Use **Load earlier activity** to move back through a long task. New activity follows the bottom while you are reading the latest entries; scrolling back preserves your position. **Latest** returns to the current activity. **Expand window** increases the reader's width and height, and **Compact view** restores its previous size. Loading the thread does not resume, steer or rerun a task.

If a model connection drops, Ada retries the task step with recorded backoff and provider retry guidance. Missing or invalid proposals receive separate native correction feedback, with at most three consecutive semantic repairs before the task waits with a concrete failure. A successful proposal resets that repair sequence. Attempts survive restart and are recorded separately, so another try can use more tokens or incur another charge. Stop and Pause interrupt retries. External actions with uncertain outcomes still require reconciliation; Ada does not repeat them blindly.

## The execution loop

1. Claim the current task revision and prepare applicable context.
2. Ask the explicitly enabled model for the next proposal.
3. Validate the proposal, current owner intent, context freshness and resource claims.
4. Record an attempt before dispatching through its adapter.
5. Retain the observed result and accounting.
6. Continue, wait, ask, fail or finish from that evidence.

A proposal is not an executed action. A successful process exit alone is not verification of the requested outcome. Ada can read the produced file, inspect a page or run an application check before completing work.

On the Codex subscription route, Ada keeps a task-scoped native thread across tool boundaries. Codex waits while Ada validates, journals and executes each proposed action. Ada then returns the actual observed result to that native call before Codex continues. This avoids a fresh setup turn after every read. The native session is an inference cache; Ada's retained task state and operation journal still determine what happened.

A changed model, reasoning selection, tool catalog or applicable task authority can require a fresh native session. Restart also rebuilds from canonical history. These boundaries preserve completed observations and do not automatically repeat their effects. Other model routes keep their own qualified continuation protocols.

Core file, command, knowledge and task tools are offered directly. Specialized browser, screen, import, document, toolkit, self-change and delegation tools are listed through `discover_tools`. The model loads an exact tool or family when needed; discovery changes the next request's schemas, not the task's authority. Loaded tools survive restart, compaction and steering. A completed discovery receipt is reconciled on restart even if shutdown interrupted its task-state update.

Familiar tools include line-ranged `read_file`, focused `edit_file`, multi-file `apply_patch`, `exec_command` and `write_stdin`. File edits verify the observed version before replacement. Tool errors retain the failed receipt and concrete correction information. Completion evidence must name successful observed operations, and delivered files must still match their claimed hashes. A failed check can remain in the result's explanation without being presented as successful evidence.

Progress prioritizes current activity over older milestones. A dispatched command or file patch has a concrete active label. A running command remains active even when its launch leaves the recent-history window. Accepting an app update is shown as a request, not proof that it deployed.

## Multiple tasks and child work

Independent tasks can proceed together. Conflicting resources, such as the same file path or browser session, prevent unsafe concurrent dispatch. A resource stays owned until cleanup is known to have completed.

A parent can delegate a bounded goal to a child, wait without model polling and inspect the child's artifact. Child completion does not automatically finish the parent. The parent integrates and verifies it. Stop propagates to owned descendants, not unrelated independent prerequisites. Cyclic dependencies are rejected.

This also supports "build what you need, then use it." If a capability is missing, Ada can develop a toolkit application as child work and then resume the original task with the verified capability.

## Context over long work

Ada retains task observations independently of the model window. It projects oversized receipts before deciding whether a durable handoff is needed, and can page full earlier results through `read_task_history`. Running or uncertain shell receipts retain their exact session identity and ownership status even when their output is shortened. Native provider reasoning is not converted into ordinary evidence. A route change reconstructs usable context from canonical records and completed tool results; it does not replay completed actions.

The next model turn keeps the latest bounded tool results and the source-change contract available during context fitting. Older history pages retain their exact observation hash and offset when shortened to references. If a provider rejects the input after optional content can no longer shrink, Ada requests a durable handoff before continuing. A rejected handoff remains an actionable failure rather than an endless retry.

Installed skill instructions already read for a task are reconstructed from their observed, hash-checked chunks separately from ordinary tool history. A context handoff therefore does not require reading the same guidance again just to get oriented. The retained guidance has a body budget; older or larger ranges keep exact recovery references. Unread gaps and changed or missing skill identities remain explicit. This preserves observed instructions without claiming that an old read proves the file is still current.

New guidance can require a fresh context review before dispatch. Late model output cannot overrule a committed Stop or a newer task revision.

Large initial knowledge offers use previews while preserving every offered identity, required dependency and change-review sequence. Successful tool results larger than 32 KiB can be shortened even when recent. Their exact operation IDs, outcome and retrieval path remain available. After at least eight native tool groups, an owner task above the preferred 64 Ki-token working input requests a durable handoff. Memory review uses a smaller 32 Ki-token working target. These are input-management targets, separate from the selected model's actual capacity and generation settings. This pass adds no output ceiling.

## Interrupted effects

Some failures prove an action never began. Others leave its external result unknown. Ada does not blindly repeat a potentially completed effect. Adapter evidence, retained observations and resource cleanup determine what can continue. A checkpoint cannot unsend a message or undo another program's action.

The native process adapter owns the launched process tree with a Windows job. A shell parent exiting does not release its still-running children. Cancellation and reconciliation apply to that owned tree, not arbitrary processes found by name.

`exec_command` can return a live `session.id` before a command finishes. The original launch keeps its resource claims while the model continues. `write_stdin` can poll output, provide input or explicitly cancel that same task's session. Another local mutation must wait until the command releases its claims. A completed command requires proof that its owned process tree is empty. Stop, Pause, steering and runtime shutdown cancel owned sessions and retain the actual terminal result. No process is detached to make a tool turn appear complete.

Stop can settle after process cleanup is proven even when the original effect remains uncertain. That does not convert uncertainty into success or permit automatic replay. Resume still requires reconciliation. Unreleased processes or retained claims keep the task recovering.

## Questions during work

A task can call `ask_owner` when a missing answer prevents progress. Ada shows the question in chat, sends a notification and keeps the task waiting without polling the model. Questions support free text, one choice or several choices. Choice questions always accept a written answer too. Send answer saves locally and resumes that task directly, preserving its goal and working context. Reconnection retries the same answer identity. Answer in chat opens the form from the task view. A failed task result remains distinct from a question awaiting an answer.

Command launches normally wait up to ten seconds for useful evidence. Empty `write_stdin` polls wait at least five seconds unless output or completion is already available. Sending actual input retains the shorter interactive wait. These waits reduce model calls spent checking an unchanged process.

Self-change candidates use an `ada/change-<id>` Git branch. After a passing evaluation, `qualify_self_change` commits that exact source before packaging, so the build can identify its evaluated commit. Staging retains a compatibility path for earlier candidates. Runtime adoption and merging with the development repository are separate operations.
