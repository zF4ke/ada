# Task delegation

The working model can create child tasks with `delegate_task`, inspect them, await results, steer active children, and read delivered text artifacts. Children use Ada's own coordinator and inherit their parent's selected model. This is separate from the experimental Codex app-server transport.

Creation records the child, parent ownership, original owner source, explicit dependencies, and successful coordination receipt in one SQLite transaction. An observation-write failure rolls back creation. Recovery releases an unfinished coordination operation without inventing a child. Replaying a committed receipt returns its original result.

Each child has a separate workspace. Explicit dependencies may refer to existing direct children. The existing dependency-cycle checks include parent completion obligations. Concurrency still uses the coordinator's worker slots and resource claims.

`await_child_tasks` registers a durable wait. The model is not polled while waiting. Completion or a child needing attention wakes the parent. Paused, failed, stopped, or blocked children remain distinguishable from completed work. The parent must resolve unfinished owned work before finishing. There is no automatic waiver of a failed child's obligation.

`steer_child_task` accepts the last observed child revision. Ordinary progress can be rebased; a newer owner control cannot. The tool is limited to direct children and cannot resume paused or stopped work. Parent Stop still propagates through descendants and cancels their active execution. Independent tasks remain independent.

`inspect_child_tasks` returns goals, controls, status, and recorded terminal results. It does not expose the model continuation or private reasoning. `read_child_file` requires a file delivered by a completed direct child, checks its recorded hash and byte length, and acquires the same file resource claim used by local tools. Changed or unrelated artifacts are rejected. The parent must assess the result against the original request.

Tests cover atomic creation, repeat delivery, recovery, owner controls, unrelated-task isolation, waiting without inference, waking on a blocked child, and a full delegated artifact integration. The fixture model chooses the expected steps. Live model delegation quality and sustained multi-task behavior remain part of acceptance work.

The desktop groups child work beneath its parent's details with a completion count. Each child retains its own controls and result disclosure. Indentation stops increasing after two levels so deeper work remains readable in a narrow window.

## Peer context and artifact delivery

`inspect_task_coordination` returns a bounded family view and ten messages after a durable cursor. `send_task_message` records a short observation for a parent, direct child or sibling. Delivery validates current parent and recipient controls. The next model step adds unseen recipient messages as peer observations, never as owner authorization. Context compaction retains the delivery cursor. The parent can inspect the family's message record.

Messages retain sender, recipient, task revisions and commit order. Repeating a committed operation does not send another message. Each sender can send twenty messages per minute. Owner pause or Stop prevents delivery; coordination does not resume those tasks.

`copy_task_artifact` transfers delivered binary or text files from a completed direct child or sibling. It streams up to 512 MiB, checks the delivered revision, size and SHA-256, verifies staged bytes, and checks task authority again before publishing. Existing files are never overwritten. Interrupted publication can recover only when the retained reference and destination still verify. File inspection and completion verification also stream bytes and honor cancellation.

Consumed messages and explicitly inspected peer context create durable evidence dependencies. Source erasure follows those dependencies even after a recipient compacts its context. Copied artifacts also preserve their source task dependency.

Tests cover nested delivery, commit-order cursors, restart, parent controls, unrelated work, consumed-context erasure and a 100 MiB binary transfer. A task-loop fixture delegates production and consumption, sends peer context and verifies the copied bytes. These deterministic checks establish the mechanism; live model coordination quality remains a separate check.
