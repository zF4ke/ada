# Conversation reads and handling

[Tool directory](../../../guide/tool-reference.md)

Open a schema for its full description and exact input contract.

| Tool | Purpose |
| --- | --- |
| [`conversation_history`](conversation_history.json) | Read sources before or after the current source and their handling. |
| [`inspect_conversation_failure`](inspect_conversation_failure.json) | Inspect recent failed conversation requests, precise retained errors, model route and proposed tool calls. |
| [`inspect_external_projects`](inspect_external_projects.json) | List independent projects registered on this server PC, their verified source folders, documentation and installed launcher status. |
| [`inspect_host_environment`](inspect_host_environment.json) | Find this Ada server host, its source checkout, installation, retained state, skill and external-history locations, and conventional user folders. |
| [`inspect_interface_contract`](inspect_interface_contract.json) | Read the native interactive reply component contract and a working example when an interactive explanation, comparison or calculator would help. |
| [`inspect_knowledge`](inspect_knowledge.json) | Read an original or derived revision, using exact revisionId for evidence. |
| [`inspect_knowledge_evidence`](inspect_knowledge_evidence.json) | Read supporting, challenging and feedback provenance without counting copied interpretations as new sources. |
| [`inspect_recent_threads`](inspect_recent_threads.json) | Read saved T3 Code or Codex conversation metadata. |
| [`inspect_schedules`](inspect_schedules.json) | Inspect owner-created schedules and current revisions before interpreting a schedule reference or edit. |
| [`inspect_task_experience`](inspect_task_experience.json) | Inspect actual task observations and the context available at dispatch. |
| [`inspect_task_progress`](inspect_task_progress.json) | Read a task’s current status, waiting reason, recent progress and result. |
| [`interpret_input`](interpret_input.json) | Finish handling the current source. |
| [`read_external_thread`](read_external_thread.json) | Read a page of saved owner and assistant messages from a local T3 Code or Codex thread. |
| [`search_external_threads`](search_external_threads.json) | Search saved conversation message text by topic words, not only thread titles. |
| [`search_knowledge`](search_knowledge.json) | Search retained knowledge for context and possible existing interpretations to revise. |
