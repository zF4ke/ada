# Task execution

A task retains its goal, intent, model route, selected evidence and operation history independently of the chat window.

## The execution loop

1. Commit the task command and its receipt.
2. Claim eligible work under its current revision and worker generation.
3. Save the model request before dispatch.
4. Validate the proposed tool calls and admit their operations.
5. Execute through the relevant adapter and record observed results.
6. Continue, wait or verify completion against the requested outcome.

Admission and final dispatch both check task intent, authority, selected evidence and resource ownership. A model transport proposes calls; it does not execute Ada tools itself. Specialized tools are discovered when useful rather than inserted wholesale into every request.

## Stop and uncertainty

Intent differs from status. A stopped task can remain in recovery while its last process exits. Stop applies to owned descendants, not independent prerequisites. Pause retains continuity. Completed tasks do not silently reopen.

Each external operation has a durable identity and distinct attempts. An uncertain outcome stays uncertain until its adapter reconciles it. Missing output is not proof that an effect never happened. Late results remain observations and cannot advance a superseded task.

Windows shell processes enter an owned job before execution. Cancellation terminates the job and cleanup checks its descendants. This is process ownership, not a filesystem or network sandbox. Browser, desktop and toolkit effects have their own contracts.

## Completion

Delivered files must match their recorded sizes and hashes. Tool observations and verification support a finish proposal. The task's completion summary records its outcome; conversational follow-through answers the owner's request and checks remaining scope. Neither a successful command nor a saved file alone proves success.

Source: [coordinator](../../apps/server/src/work/coordinator.ts), [work store](../../apps/server/src/work/store.ts), [tools](../../apps/server/src/work/tools.ts), [Windows process adapter](../../apps/server/src/work/process.ts). See [task controls](../guide/work.md) and [verification](../guide/validation.md).
