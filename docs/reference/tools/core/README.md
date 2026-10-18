# Core task tools

[Tool directory](../../../guide/tool-reference.md)

Open a schema for its full description and exact input contract.

| Tool | Purpose |
| --- | --- |
| [`apply_patch`](apply_patch.json) | Apply a Codex-format patch to relative task workspace paths, including changes/<id>/candidate paths. |
| [`ask_owner`](ask_owner.json) | Ask one concise question needed to continue this task. |
| [`calendar_events`](calendar_events.json) | Read Google Calendar events in a time range of at most 366 days. |
| [`calendar_list`](calendar_list.json) | Read the connected Google account calendar list. |
| [`calendar_task_lists`](calendar_task_lists.json) | Read Google Tasks lists, separate from calendar event calendars. |
| [`calendar_tasks`](calendar_tasks.json) | Read tasks from a Google Tasks list. |
| [`compact_task_context`](compact_task_context.json) | Replace working conversation history with a concise task handoff. |
| [`consolidate_knowledge`](consolidate_knowledge.json) | Merge redundant statement or relationship interpretations with the same scope, authority, uncertainty and validity, or undo a merge. |
| [`discover_tools`](discover_tools.json) | Load specialized tools for the next model request by family or exact name. |
| [`edit_file`](edit_file.json) | Replace one exact oldString with newString in a UTF-8 workspace file. |
| [`exec_command`](exec_command.json) | Start a Windows PowerShell command in this task workspace. |
| [`finish_task`](finish_task.json) | Finish with a plain summary for the owner: what changed and what it means, naming the actual work or notes. |
| [`inspect_file`](inspect_file.json) | Stream a regular workspace file up to 512 MB and return its exact SHA-256 hash and byte length without converting binary content to text. |
| [`inspect_knowledge`](inspect_knowledge.json) | Read an original or derived revision, using exact revisionId for evidence. |
| [`inspect_knowledge_evidence`](inspect_knowledge_evidence.json) | Read supporting, challenging and feedback provenance without counting copied interpretations as new sources. |
| [`inspect_knowledge_processing`](inspect_knowledge_processing.json) | Page pending intake digestion and changed-evidence reviews. |
| [`inspect_task_experience`](inspect_task_experience.json) | Inspect actual task observations and the context available at dispatch. |
| [`list_files`](list_files.json) | List one workspace directory. |
| [`list_skills`](list_skills.json) | Discover conventional installed SKILL.md instructions in known project and global skill roots. |
| [`read_file`](read_file.json) | Read a UTF-8 workspace file. |
| [`read_skill`](read_skill.json) | Read a discovered skill or its UTF-8 reference file progressively. |
| [`read_task_history`](read_task_history.json) | Read durable execution evidence for this task, including results no longer in working context. |
| [`report_task_progress`](report_task_progress.json) | Send the owner a useful finding or interim answer in Messages while this task continues. |
| [`revise_knowledge`](revise_knowledge.json) | Create or revise evidence-backed statements, relationships, experiences, or groups. |
| [`run_shell`](run_shell.json) | Run Windows PowerShell 5.1 in this task workspace, initially with ErrorActionPreference Stop. |
| [`search_knowledge`](search_knowledge.json) | Request another knowledge offer for this task, preserving current selections as direct references. |
| [`select_knowledge`](select_knowledge.json) | Commit selection for the current knowledge offer. |
| [`wait_for_update`](wait_for_update.json) | Wait quietly before checking an authorized source again. |
| [`web_search`](web_search.json) | Search the web using the owner-configured Serper account. |
| [`write_file`](write_file.json) | Write a UTF-8 destination file and read it back to verify its bytes. |
| [`write_stdin`](write_stdin.json) | Poll an owned shell session with empty chars, send UTF-8 stdin, or cancel its process tree with cancel true. |
