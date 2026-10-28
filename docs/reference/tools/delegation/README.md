# Delegation

[Tool directory](../../../guide/tool-reference.md)

Open a schema for its full description and exact input contract.

| Tool | Purpose |
| --- | --- |
| [`await_child_tasks`](await_child_tasks.json) | Wait without polling the model until direct children complete or need attention. |
| [`copy_task_artifact`](copy_task_artifact.json) | Copy a verified binary or text artifact from a completed direct child or sibling into this task workspace. |
| [`delegate_task`](delegate_task.json) | The owner root may create up to three unfinished or failed direct children for substantial independent outcomes. |
| [`inspect_child_tasks`](inspect_child_tasks.json) | Read child goals, current controls, revisions, and recorded results. |
| [`inspect_task_coordination`](inspect_task_coordination.json) | Inspect this parent task family, explicitly linked owner root tasks with bounded recent progress, and ten ordered coordination messages after a cursor. |
| [`read_child_file`](read_child_file.json) | Read a UTF-8 artifact delivered by a completed direct child. |
| [`send_task_message`](send_task_message.json) | Send a short observation to your parent, direct child, sibling, or an explicitly linked owner root task shown by inspect_task_coordination. |
| [`steer_child_task`](steer_child_task.json) | Revise active direct child work, or reuse a failed child whose run intent and released cleanup permit it, using its last observed revision. |
