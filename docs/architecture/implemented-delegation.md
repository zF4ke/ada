# Task delegation

The working model can create child tasks with `delegate_task`, inspect them, await results, steer active children, and read delivered text artifacts. Children use Ada's own coordinator and inherit their parent's selected model. This is separate from the experimental Codex app-server transport.

Creation records the child, parent ownership, original owner source, explicit dependencies, and successful coordination receipt in one SQLite transaction. An observation-write failure rolls back creation. Recovery releases an unfinished coordination operation without inventing a child. Replaying a committed receipt returns its original result.

Each child has a separate workspace. Explicit dependencies may refer to existing direct children. The existing dependency-cycle checks include parent completion obligations. Concurrency still uses the coordinator's worker slots and resource claims.

`await_child_tasks` registers a durable wait. The model is not polled while waiting. Completion or a child needing attention wakes the parent. Paused, failed, stopped, or blocked children remain distinguishable from completed work. The parent must resolve unfinished owned work before finishing. There is no automatic waiver of a failed child's obligation.

`steer_child_task` accepts the last observed child revision. Ordinary progress can be rebased; a newer owner control cannot. The tool is limited to direct children and cannot resume paused or stopped work. Parent Stop still propagates through descendants and cancels their active execution. Independent tasks remain independent.

`inspect_child_tasks` returns goals, controls, status, and recorded terminal results. It does not expose the model continuation or private reasoning. `read_child_file` requires a file delivered by a completed direct child, checks its recorded hash and byte length, and acquires the same file resource claim used by local tools. Changed or unrelated artifacts are rejected. The parent must assess the result against the original request.

Tests cover atomic creation, repeat delivery, recovery, owner controls, unrelated-task isolation, waiting without inference, waking on a blocked child, and a full delegated artifact integration. The fixture model chooses the expected steps. Live model delegation quality and sustained multi-task behavior remain part of acceptance work.

The desktop groups child work beneath its parent's details with a completion count. Each child retains its own controls and result disclosure. Indentation stops increasing after two levels so deeper work remains readable in a narrow window.

Sibling messaging and arbitrary binary artifact transfer remain unfinished. Child results can inform the parent, and the parent can steer active children through the current contract.
