# Automatic memory review

[Tool directory](../../../guide/tool-reference.md)

Open a schema for its full description and exact input contract.

| Tool | Purpose |
| --- | --- |
| [`compact_task_context`](compact_task_context.json) | Replace working conversation history with a concise task handoff. |
| [`consolidate_knowledge`](consolidate_knowledge.json) | Merge redundant statement or relationship interpretations with the same scope, authority, uncertainty and validity, or undo a merge. |
| [`finish_task`](finish_task.json) | Finish with a plain summary for the owner: what changed and what it means, naming the actual work or notes. |
| [`inspect_knowledge`](inspect_knowledge.json) | Read an original or derived revision, using exact revisionId for evidence. |
| [`inspect_knowledge_evidence`](inspect_knowledge_evidence.json) | Read supporting, challenging and feedback provenance without counting copied interpretations as new sources. |
| [`inspect_knowledge_processing`](inspect_knowledge_processing.json) | Page pending intake digestion and changed-evidence reviews. |
| [`inspect_task_experience`](inspect_task_experience.json) | Inspect actual task observations and the context available at dispatch. |
| [`read_task_history`](read_task_history.json) | Read durable execution evidence for this task, including results no longer in working context. |
| [`report_memory_insight`](report_memory_insight.json) | Tell the owner about a material contradiction, useful connection, or question found during this memory review. |
| [`revise_knowledge`](revise_knowledge.json) | Create or revise evidence-backed statements, relationships, experiences, or groups. |
| [`search_knowledge`](search_knowledge.json) | Request another knowledge offer for this task, preserving current selections as direct references. |
| [`select_knowledge`](select_knowledge.json) | Commit selection for the current knowledge offer. |
