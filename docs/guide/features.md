# Feature directory

[Start](../../README.md) | [Diagrams](../architecture/system-map.md) | [Component internals](../architecture/components.md) | [Exact tool contracts](tool-reference.md)

This directory connects an owner action to its result and explanation. Chat examples express intent, not special commands. Ada still needs a working model and the relevant input or account. A tool being implemented does not establish that every provider or external application works.

## Conversation and continuity

| Capability and purpose | How to use it | What to look for | Read / diagram |
| --- | --- | --- | --- |
| Shared input accepts discussion, notes and work without switching modes | Type in the top composer. Enter submits; Shift + Enter adds a line | The saved checkmark follows a committed server receipt | [Conversation](conversation.md), canvas 02 |
| Quiet notes retain useful information without unnecessary replies | "My spare key is in the blue cabinet. Just saving a note." | Saved source and interpreted handling; no task is needed | [Conversation](conversation.md#examples), canvas 02 |
| Mixed intentions keep one natural message intact | "I prefer short errands lists. Also draft tomorrow's list." | Separate source-linked knowledge and task consequences | [Conversation](conversation.md), canvas 02 |
| Tentative thoughts stay tentative | "Maybe I should learn Italian someday." | A tentative interpretation rather than automatically started work | [Conversation](conversation.md#examples), canvas 02 |
| Targeted clarification avoids acting on material ambiguity | Refer to a task by goal, or select Discuss this task in Tasks | A clarification or task hold identifies what is unresolved | [Tasks](work.md), canvases 02 and 05 |
| Corrections and delayed feedback update current understanding | Explain what changed and its scope | A new interpretation/revision, with the original retained | [Memory](memory.md#learning-and-emerging-skills), canvases 03 and 04 |
| Dismiss/history manage presentation | Dismiss a saved input; open history; explicitly restore visibility if wanted | Hidden inputs remain retained and retrievable; history never resubmits them | [Conversation](conversation.md#dismissal-is-not-deletion), canvas 13 |
| Draft/outbox recovery survives disconnection | Keep typing when disconnected; reopen after a client crash | Draft stays a draft; queued submissions retain command identities | [Getting started](getting-started.md), canvas 13 |
| Floating navigation keeps the composer available | Use the left rail for Conversation, Tasks, Apps, Memory, Costs and Recovery | View changes preserve the composer and current task target | [Getting started](getting-started.md#find-your-way-around), canvas 13 |

## Reminders and scheduled tasks

Ask for a reminder at an explicit time or ask Ada to begin a task later. The Tasks view has schedule editing, pause/resume, cancellation and reminder dismissal. Cancelling a schedule keeps already started tasks. [Schedule guide](schedules.md).

## Memory, evidence and imports

| Capability and purpose | How to use it | What to look for | Read / diagram |
| --- | --- | --- | --- |
| Memory search retrieves prior evidence | Ask about retained information, or search Memory | A record with source and revision information, not only an untraceable summary | [Memory](memory.md), canvases 03 and 04 |
| Optional meaning search finds related wording | Configure the separate embedding route, then index eligible records | Current-generation coverage and explicit failures/gaps | [Models](models.md), canvases 04 and 08 |
| History/provenance explain current understanding | Inspect a Memory record and expand revisions/evidence | Earlier revisions, sources and current qualifications | [Memory](memory.md#inspect-without-becoming-the-memory-administrator), canvas 03 |
| Connections/groups expose emerging abilities for debugging | Open optional connection inspection | Typed relationships and shared members; proximity is not a competence score | [Memory](memory.md#learning-and-emerging-skills), canvas 03 |
| Task-specific activation selects useful context | Happens during task execution; inspect through task/memory evidence | Selections, exclusions, purposes, gaps and changed-evidence reviews | [Component reference](../architecture/components.md#retrieval-and-activation), canvas 04 |
| Requested review/digestion revisits retained material | "Review these imported notes and identify contradictions." | Review dispositions and supported revisions; no forced interpretation of every source | [Memory](memory.md), canvas 04 |
| Memory findings bring useful questions back to you | Review runs after imports, revisions, feedback and task results | A grounded chat finding with inspectable evidence and a desktop notification | [Memory](memory.md#learning-and-emerging-skills), canvas 17 |
| Consolidation removes redundant interpretations without duplicating truth | Ask Ada to inspect and consolidate genuine duplicates | Compatible scoped interpretations merge with source lineage retained; undo is revision-checked | [Memory](memory.md#learning-and-emerging-skills), canvas 04 |
| Bulk text/JSONL intake preserves identity and progress | Ask Ada to import an identified file accessible to its task | Source count, byte progress, committed cursor and retained original | [Memory](memory.md#importing-existing-material), canvas 07 |
| Discord preparation preserves exported message context | Supply an export and ask to prepare/import it | Author, time, order and attachment availability; no Discord login implied | [Capabilities](capabilities.md#images-and-documents), canvas 07 |
| PDF extraction retains page evidence | Ask to extract a retained PDF's text | Page ranges and next-page cursor; scanned pages may need rendering | [Capabilities](capabilities.md#images-and-documents), canvas 07 |
| Image/page inspection enables visual questions | Provide an image, or ask to render a PDF page and inspect it | A capable enabled model's observation tied to retained bytes | [Capabilities](capabilities.md#images-and-documents), canvases 07 and 09 |
| Permanent deletion removes explicit derivatives and managed copies | Inspect a source, preview deletion, then use permanent deletion | Reviewed affected scope, deletion markers and cleanup result | [Memory](memory.md#deletion-and-backups), canvas 10 |

## Work and tools

| Capability and purpose | How to use it | What to look for | Read / diagram |
| --- | --- | --- | --- |
| Independent tasks continue across conversation changes | Ask for several distinct outcomes | Separate task IDs, status and results in Tasks | [Tasks](work.md), canvases 05 and 06 |
| Steer/pause/Stop/resume control intended work | Use a clear task reference in chat or task controls | A committed intent revision; Stop survives restart | [Tasks](work.md), canvas 05 |
| Child work builds or researches part of a larger outcome | Ask for the full outcome; Ada may delegate a bounded subtask | Parent-child links, child results, and parent verification | [Tasks](work.md), canvas 06 |
| Resource coordination avoids conflicting admitted operations | Automatic when tasks claim the same resource | A waiting task rather than concurrent incompatible writes | [Tasks](work.md), canvas 06 |
| Context handoff permits longer tasks | Automatic under context pressure; Ada may also choose it | A retained compact handoff; earlier operations remain readable | [Tasks](work.md), canvas 05 |
| File tools produce inspectable artifacts | "Create the CSV, read it back and verify its row count." | Observed hash/byte count and evidence supporting the finished result | [Capabilities](capabilities.md#files-and-processes), canvas 05 |
| Shell execution enables development and native programs | Request the development outcome or explicit shell work | Owned process result and verified artifacts; exit code alone is insufficient | [Capabilities](capabilities.md#files-and-processes), canvas 05 |
| Controlled browser sessions support web work | Ask to research or use a website | Current page observations, target identities and retained evidence | [Capabilities](capabilities.md#browser-work), canvas 09 |
| Browser handoff allows personal interaction | When the task waits, use Open browser; act; choose Continue | The same session resumes. Stop closes it | [Capabilities](capabilities.md#browser-work), canvas 09 |
| Upload/download connects task files to browser work | Ask for the intended transfer with identified files | Verified upload input or retained download output | [Tool contracts](tool-reference.md), canvas 09 |
| Screen sharing makes a selected source available | Choose a screen/window; stop via launcher or tray | Fresh frames only when requested; no continuous model polling | [Capabilities](capabilities.md#screensharing-versus-computer-use), canvas 09 |
| Native computer input interacts with Windows | Ask an explicit task to observe and act on the target | A fresh validated observation followed by retained action evidence | [Capabilities](capabilities.md#screensharing-versus-computer-use), canvas 09 |
| Personal toolkit applications extend your capabilities | Ask to build/check a needed program and use it on the original task | Checked release, declared actions, versioned app data and parent result | [Capabilities](capabilities.md#personal-toolkit), canvas 06 |
| App views/pinned windows expose operational state | Open Apps and a registered program; pin a supported view | Shared app identity and active release, not an independent state copy | [Capabilities](capabilities.md#personal-toolkit), canvases 06 and 13 |

## Models, costs and recovery

| Capability and purpose | How to use it | What to look for | Read / diagram |
| --- | --- | --- | --- |
| Explicit model selection controls quality/access tradeoffs | Open the picker, enable/select the desired route and test it | Exact model/provider policy; connection discovery alone is not inference | [Models](models.md), canvas 08 |
| Free-route enforcement avoids a hidden paid fallback | Keep a verified free route selected | Quota/repricing failure preserves work rather than silently charging elsewhere | [Models](models.md), canvas 08 |
| Codex subscription access uses supported account transport | Sign in through Codex, then check/test the route in Ada | A real successful request; subscription usage is distinct from API cost | [Models](models.md), canvas 08 |
| Cost reporting distinguishes evidence from estimates | Open Costs and inspect an attempt when needed | Observed, estimated and unknown values; separate embedding accounting | [Models](models.md), canvas 08 |
| Checkpoints retain a local recovery point | Use Recovery or ask Ada to create a checkpoint | Verified database/asset snapshot; pin/remove as needed | [Recovery](recovery.md), canvas 10 |
| Compatible data restoration preserves later intent | Preview a selected checkpoint in Recovery | Older understanding applied as revisions; newer input, Stops and deletions retained | [Recovery](recovery.md), canvas 10 |
| Model settings restoration remains explicit | Use the separate settings preview/restore operation | Route/access/charging changes disclosed independently of memory restore | [Recovery](recovery.md), canvas 10 |
| App version restoration respects newer operational data | Ask to restore the selected toolkit release | Compatible state retained, incompatible restoration refused | [Capabilities](capabilities.md#personal-toolkit), canvas 06 |
| Evaluated self-change lets Ada improve its implementation | Request a concrete improvement with observable success criteria | Separate baseline/candidate, retained evaluations and staged bytes | [Recovery](recovery.md#ask-ada-to-improve-itself), canvas 11 |
| Module/whole-engine adoption switches at safe points | Ask to adopt a qualified change | Exact package identity, readiness, saved draft and one coordinator | [Recovery](recovery.md#two-update-paths), canvas 11 |
| Reversible schema qualification protects current data | Part of a complete engine change when schema differs | Forward/reverse checks on copies, runtime probes and committed migration receipt | [Recovery](recovery.md#schema-changes), canvas 11 |

## Not current capabilities

Ada implements explicit reminders and scheduled tasks, evidence-triggered memory review, and remote Tailscale connections. Cloud hosting, Linux and mobile clients remain deferred. A retained weekly list does not schedule notifications. Provider and hardware acceptance limits remain in [verification](validation.md).

The task and conversation contracts are generated from the code in the [tool reference](tool-reference.md). They give exact required arguments and tool-specific constraints. The directory above covers the owner-facing features, including actions that are UI controls rather than model tools.
