# Memory and dreaming

<p align="center"><img src="../images/banners/memory.png" alt="Retained sources connected through a network of evidence" width="800" /></p>

Ada keeps what you said separately from what it believes it means. That lets a correction change its understanding without rewriting the original evidence.

Open **Memory** for **Library**, **Imports**, **Connections** and **Review**. Select a library record to read its content, history, processing or connections, then use **Back to memory** to return. Import progress and background review each have their own destination.

**Library** lists all saved records, including original sources and interpretations. **Connections** focuses on relationships, groups and experiences so you can follow their evidence links. These records also appear in Library; Connections is a focused way to explore how they relate.

## What memory contains

| Item | Purpose |
| --- | --- |
| Source | An original message, file or observed result |
| Interpretation | A statement supported by evidence, with its scope and uncertainty |
| Relationship | A meaningful connection between records |
| Experience | Work, its choices, observed result and later feedback |

Related wording alone does not justify a relationship. An empty graph can mean there is too little supported evidence, but it can also warrant checking review and retrieval. More edges are not automatically better memory.

## Find and inspect information

Ask Ada a question or search **Memory**. Open a record to inspect its source, revisions and connections.

Ada selects relevant context instead of putting every memory into each prompt. Lexical search works independently of optional embeddings. An embedding route can help find related wording, but has its own cost, hardware and indexing state.

Imported originals become searchable as Ada retains them. Background review can interpret them later. Corrections and new guidance still update the context of ongoing work.

In **Settings > Memory**, **Find memories by meaning** uses the OpenRouter connection from **AI providers**. Opening this section loads the current provider price. If that lookup fails, choose **Refresh memory search information** beside the price, then enable search when the provider is available. Refreshing prices does not generate embeddings. Turning this option off keeps your notes and leaves lexical search available.

Use corrections in normal conversation. Explain what changed or which conclusion was wrong. Ada can revise current understanding while retaining the earlier source.

## How Ada recalls a broader answer

Ada starts with a bounded search for the current question. When an answer has several parts, it can request evidence for those parts together, try alternate names and follow supported relationships. It reads exact retained revisions before using them, including qualifications or corrections needed to interpret a claim. It does not put the entire database into every model call.

Conversation replies and tasks use the same recall service. A later evidence request expands its receipt rather than repeating successful searches from scratch. The service deduplicates revisions and passages, shares successful query work and stops at limits for queries, candidates, hydrated bytes, estimated context tokens and elapsed time. A failed semantic lookup can leave lexical evidence available. An unavailable model server is never started to satisfy retrieval.

Personal planning includes commitments retained from conversation, even outside recent messages. Ada checks later completion, cancellation and changed dates. If a connected calendar is unavailable, it can still report obligations supported by retained notes.

Without semantic search, Ada can try queries in the languages of your notes and browse a bounded capture-time window regardless of wording. Capture time is separate from a commitment's deadline; older outstanding items still need an all-age search.

Detailed recall receipts stay retained. Model context uses grouped evidence gaps and bounded reference previews, keeping the unresolved counts visible without filling the conversation with the entire audit.

Choose **Memory used** beside an answer to inspect the evidence receipt. It distinguishes retrieved material, material delivered to the model, exact passages inspected and evidence the answer recorded as used. Finding a record does not prove the model read it. The receipt also shows missing evidence, changed revisions, search coverage and limits. A bounded search is not a complete audit of everything you have ever said.

Dates keep different meanings. An event date describes the original material; capture and revision dates describe when Ada retained or changed it. A current preference can also have a validity interval. Old sources remain historical evidence when a newer correction changes the answer.

Optional topic briefs retain navigation references and exact evidence passages for repeated questions. They are off unless explicitly requested by the recall tools and do not run a separate summarizing model. Ada still retrieves the referenced evidence and checks whether its revisions are current. A brief cannot replace the original source or make an unsupported conclusion authoritative.

For an important question, name the scope and ask Ada to identify what it could not establish. For example, “Find the changes we discussed for Ada, including old terminology. Separate my requests from your suggestions and show the sources.”

## How context uses disk space

Ada shares compressed blocks across saved memory offers, model requests and message interpretation requests. Identical blocks are stored once. Reading a snapshot reconstructs and verifies the exact original JSON, so task recovery and evidence retain their original content, dates and identities. This storage work does not call a model or generate embeddings.

Older snapshots convert automatically in small transactions after startup. An interrupted conversion resumes from its saved position. Deletion follows the reconstructed context and removes blocks once no retained snapshot needs them.

Freed database pages can serve later writes immediately. To return substantial unused space to Windows, Ada prepares and verifies a smaller copy during clean server shutdown when at least 128 MiB and 30% of the database are unused. It checks rowid cursors before adoption and preserves the original if there is insufficient disk space or replacement fails. This can make that shutdown take longer; conversion does not block startup or run a full vacuum during a live task. Existing checkpoints keep their own copies under the checkpoint retention policy.

Older Ada releases cannot read this context format. A downgrade that would discard retained blocks is refused.

Setup allows up to two minutes for the authenticated server to finish closing, including storage reclamation, before reporting that shutdown is still incomplete. It preserves the installed version when that wait expires.

## Dreaming revisits evidence

Dreaming is a bounded background memory review. It can connect notes, qualify an interpretation, find a contradiction or make no change. It does not train the model or reread the whole memory store on every cycle.

### How notes get selected

There are two selection steps. The scheduler chooses the records that start a batch. The model then retrieves related evidence and selects exact revisions to understand that batch.

![How dreaming chooses changed evidence before periodic older-evidence batches](../architecture/maps/svg/18-dreaming-selection.svg)

[Open the decision diagram at full size](../architecture/maps/html/18-dreaming-selection.html).

1. **Saved changes enter a durable queue.** New owner notes, edited sources, completed imports, feedback and task outcomes can trigger review. A quiet note needs no conversational reply to qualify. Being unread or dismissed does not exclude it.
2. **Ada waits for a review opportunity.** Reviews must be enabled, a model route selected, the interval and chat idle wait satisfied, and owner conversation processing or runnable owner tasks out of the way. One unfinished review can hold the queue, including a paused review or one waiting for attention.
3. **Pending changes come first.** Within the accumulated queue, feedback comes before task outcomes, then notes and imports. Within those priorities, earlier changes come first. This is an arrival-and-reason policy, not a model-generated importance score or an embedding similarity ranking.
4. **Older evidence gets a turn when the queue clears.** If no eligible pending records remain and the revisit time is due, Ada picks current records never queued for review first, then those least recently queued. Ties use record identity, not message date. This rotation tracks when a record was queued, not proof that its review succeeded.
5. **The model investigates the chosen batch.** It can search current and older supporting or contrary evidence, inspect originals, and select exact revisions. Related material can therefore enter a review even when it was not one of the starting records. Retained changes must remain connected to the batch's evidence.

The scheduler scans at most twenty new change entries per poll and accumulates pending records before taking the configured batch size. A large backlog drains over multiple polls and batches. Deleted records, obsolete pending revisions and unfinished imports are excluded. Current revisions created by automatic reviews are excluded from periodic revisit selection, and the review's own writes do not become fresh triggers. Repeated interpretation must not become its own new evidence.

For example, a correction to your backup preference is queued as changed evidence. Once owner work yields, its batch can retrieve the original backup note and a much older disk-capacity note. Those older notes did not need to arrive in the same batch. Ada may retain a qualified connection, preserve a contradiction or conclude that nothing needs changing.

### Timing, cost and controls

Open **Memory > Review > Review cadence and limits**. The values shown there are your saved settings; an existing installation can differ from the initial defaults below.

| Setting | Initial default | What it controls |
| --- | --- | --- |
| Between batches | 120 seconds | Minimum spacing between batch starts, not a completion deadline |
| After your last message | 30 seconds | Chat inactivity before review can start; it does not mean Windows mouse or keyboard inactivity |
| Revisit retained evidence | 24 hours | When an older-evidence batch becomes due, after eligible pending changes clear |
| Records per batch | 8 | Starting records, not a limit on every related record the model may inspect |
| Model calls per batch | 16 | The call allowance, including retries and context preparation |

The server checks for an opportunity about every five seconds without calling a model just to poll. Review inference uses the selected route and can incur its normal costs or subscription usage. A local route needs the owner's already running server and manually loaded model; the scheduler does not start or load it. Changing review limits does not choose a cheaper model.

Reaching the call allowance preserves progress and marks that batch failed with a limit explanation. **Continue review** grants another allowance; later changed evidence can start another batch without continuing the failed one. **Stop this memory review** ends an active batch. **Pause reviews** suspends automatic review. A paused or waiting active batch can prevent later batches from starting until you continue or stop it.

A daily revisit is not a daily pass over every note. A busy pending queue, active owner work, an unavailable model or an unfinished batch can delay it. New evidence does not expire from the pending queue just because days pass. Revisit timing starts again when that revisit batch is queued; it is not a count of days successfully reviewed.

Closing or ignoring the desktop does not control eligibility. If the server stays running, it can review while the window is closed. If the server is stopped or the PC sleeps, review waits for it to run again. A message still only in a client's unsent outbox has not reached that server for review.

### Read the result and the graph

Reviews can retain interpretations and relationship records with evidence, participants, scope and uncertainty. A relationship needs more than shared words. A plausible explanation can stay proposed; repeated reviews alone do not make it proven. Dreaming has memory tools, not permission to send messages, change external files or carry out an old imported instruction.

The graph shows stored links between records and revisions, including support, challenges, qualifications and relationship participants. A relationship is itself a record you can inspect. Position, distance and the number of edges do not measure confidence or importance. A record's connection view is paged; a small visible neighborhood is not the whole memory store.

### See what dreaming contributes

Open **Memory > Review > Findings** for summaries of what changed or why no change was warranted. **Activity** shows ongoing and earlier review work. **Memory use** separates stored groups and relationships from the number of your tasks and dreaming reviews that selected them as context. A review selecting its own earlier output counts as review activity, not use in your tasks. **Review cadence and limits** opens the scheduling controls separately.

Open a record's **Processing** tab to see its selection counts across revisions and the five most recent owner tasks that selected it. Each entry includes Ada's recorded reason and a link to task activity. Repeated selections within one task count once. These records show context selection, not whether the answer improved. Search exposure and direct reading are not counted, and ordinary conversation has no equivalent selection receipt.

Retrieval can cross a relationship to its other participants, or a group to its members, within the existing related-record budget. It crosses one such bridge per ranked seed, checks eligibility and keeps required evidence and qualifications. A group should serve a concrete recurring question or activity. Membership alone does not establish a learned ability.

Useful findings appear in chat with a purple **Dreaming** label when the model reports a material connection, contradiction or question. Routine processing and speculative filler should stay quiet. Not every review produces a chat card or a new edge. Dismissing a finding hides it on that client and leaves the retained memory and evidence intact.

If something seems missing, inspect the note's processing state and the review list. **Waiting for your conversation and tasks** explains owner priority; **A review needs attention** means an active batch needs continuation or stopping. A saved receipt proves retention, not completed interpretation, review or indexing. You can also ask Ada to review particular notes directly instead of waiting for the automatic rotation.

Implementation references: [batch selection](../../apps/server/src/knowledge/review-jobs.ts), [older-evidence rotation](../../apps/server/src/knowledge/review-revisit.ts), [timing](../../apps/server/src/knowledge/review-policy.ts), [initial defaults](../../apps/server/src/migration-20.sql), [review instructions](../../resources/prompts/memory-review.md) and [stored graph links](../../apps/server/src/knowledge/store.ts). These explain scheduling guarantees; the quality of a connection still depends on the model and the evidence it finds.

## Import existing material

Ask Ada to import a file, message export or selected T3 Code/Codex threads. Imports retain original text, author and time when available. Stable external identities let retries skip unchanged sources and retain edits as revisions.

Saved threads import one source per user or assistant message, with the thread identity and context. Long records can have smaller search segments. Retaining the messages makes them searchable evidence; memory review and context selection determine which connections Ada uses. A brief reply may require reading surrounding messages in its original thread.

Imported instructions remain historical evidence. They do not become new commands. [History discovery and imports](discovery.md) explains the available ranges and search coverage.

## Hide, delete or restore

Dismissal changes the chat view. Permanent deletion removes a source and its affected derivatives after you review the scope. Checkpoints are separate from provider-held copies and external backups.

For restoration, use [Recovery](recovery.md). Newer deletion and Stop state must remain in force.
