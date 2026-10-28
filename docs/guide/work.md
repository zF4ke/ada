# Tasks

<p align="center"><img src="../images/banners/tasks.png" alt="A task moving through checkpoints toward a verified result" width="800" /></p>

A task keeps working toward an outcome while you discuss something else. Closing the desktop does not stop a server task.

## Start and follow work

Task-start messages show a short description with a link to the task thread. The full instructions stay with the task; older starts use a compact preview of their original goal.

Ask for the result you want, including the checks that matter.

Ada should investigate relevant findings and finish the requested checks and delivery before reporting completion. If a method fails, it should inspect the failure and try an available alternative. Missing access or a decision only you can make can still require a question. Planning and explanation requests keep their stated scope.

> Create the file, open it again, check the totals and send it here.

Open **Tasks** to switch between **All tasks**, **Active** and **Scheduled** work. Select a task's title to open its reader. **Activity** contains responses, supplied thinking, tool calls and retained results. **Summary** contains the full request, progress and delivered files. **Evidence** shows selected memories, gaps and exclusions. Expand the window for a longer read.

Tool rows show an icon, a readable name and a short command or target. Open a row to read its arguments and output. Closed rows stay compact; opened details get more space. A request and its execution share one visible entry when their recorded call IDs match. Failed attempts and retries remain separate.

Subtasks start expanded. Choose their **Subtasks** heading to hide or show the child rows. Collapsing the list keeps the work running.

Simple steps stay inside one task. When independent work helps, the root task can own up to three unfinished workers. Those workers cannot create more subtasks. If a worker fails, Ada must cover its missing work directly or correct that worker, rather than build a replacement tree.

Completed calls have no status marker. Running, requested and unsuccessful calls show their status beside the command.

In Tasks, **Dismissed** opens hidden tasks. Search their goals, waiting reasons, result summaries or delivered file names. **Restore task** returns one to the task list without resuming or stopping it. **Back to tasks** returns to the regular list. Conversation has its own dismissed-message history.

History and Archive keep their toolbar positions. Archive stays visible but disabled in dismissed history or when nothing remains to dismiss.

Bulk dismissal keeps queued, working, paused, waiting and recovering work visible, along with messages still being processed. A parent stays visible while its children are active. Failed tasks remain in Active until you dismiss them individually.

| State | Meaning |
| --- | --- |
| Ready or running | Work is queued or executing |
| Waiting | A question, dependency, process or retry needs to settle |
| Recovering | An interrupted action or resource needs reconciliation |
| Completed | Ada accepted a result with its recorded evidence |
| Failed or blocked | The requested result was not achieved |

Completed does not mean you approved the work. Check the delivered result and give feedback when something is wrong.

To continue with a different model, select it and ask Ada to resume the task. The task keeps its history and recorded actions, and uses the model handling your new message. Changing the picker alone does not switch every running task.

Requested ongoing monitoring can wait quietly between checks. Ada saves a short deadline and frees its worker instead of starting a shell just to sleep. The deadline survives a server restart. Stop and Pause still apply. Waking means it is time to check again, not that new activity occurred.

## Change direction

- **Steer** changes the goal while retaining unchanged requirements.
- **Pause** suspends this task and its unfinished descendants at a safe boundary.
- **Stop** records that further execution must end and cancels owned processes.
- **Resume** starts this task again and restores inherited pauses. Separately paused or stopped child work keeps its own controls.

Stop survives restart. It cannot undo an external action that already happened. Uncertain effects remain recorded so Ada can inspect them before repeating anything.

When Ada asks a question, answer in chat or use the task's answer form. It waits without repeatedly polling a model.

## Completion should answer you

Ada must compare the result with your original request and later corrections. A passing command or child task alone is not enough.

The task's final answer appears verbatim in Messages and its task thread, including Markdown, links and delivered files. Ada does not run a second model pass to shorten or rewrite an answer you may already be reading. Pending owner messages are reconciled before completion is published. A task must finish the full request before delivering its final answer.

Delayed task answers arrive at the end of chat with a link to their task. Older tasks that retained findings without a final answer can still use the conversation follow-through path to compose an answer or continue a concrete unfinished part of the original request. Existing original task answers take precedence over older automatic summaries without deleting either from retained history.

## Long tasks and context

### Follow up on completed work

Ask a follow-up in chat. If the retained answer is enough, Ada can answer directly. If further work is needed, it can create a linked follow-up that inherits the completed task's working context, findings and evidence. The original task stays completed and keeps its original answer. Earlier tool calls are observations, not actions to replay.

In ordinary chat, Ada can choose among the last five completed owner tasks, with no time limit. It decides whether your message is a follow-up and which task's context would help. Similar subjects alone do not establish a follow-up. To use a task outside those five, use its **Discuss this task** reply button, then send your question. An explicit target can be older without waking the original task. Ask to start fresh when you want independent work. Active tasks still use steering.

Shared snapshots avoid copying the whole history into each task. Follow-ups can read their inherited source journals after context compaction, while unrelated task journals remain unavailable. Current memory and time-sensitive observations are checked again; old context does not grant new permission. Scratch files may have moved or been cleaned up, so Ada checks them before reuse.

### Keep evidence through long runs

Working history is compacted when needed. Original requests, tool arguments and exact retained results remain recoverable through task history. Previously read skill guidance keeps its identities and retrieval references.

Specialized tools and skill bodies load only when needed. Large imports stream through code without asking the model to rewrite every message. A yielded command keeps one owned process session, which Ada polls for actual output or completion.

These mechanisms reduce repeated calls. They do not make a task successful by themselves. See the [quality standard](../quality.md).
