# Memory and learning

[Guide index](../../README.md) | [Memory diagram](../architecture/system-map.md#memory-and-learning)

Ada stores one connected body of knowledge. The database is not the model's context window, and storage is not model training. Models see selected evidence through prompts and tool results.

## What is retained

| Record | Purpose |
| --- | --- |
| Source | Original note, imported text or observation with its origin |
| Statement | A qualified fact, inference, preference or instruction supported by sources |
| Relationship | A connection with participants, context, evidence and uncertainty |
| Experience | Choices and exposed context linked to a task outcome and later feedback |
| Group | A revisable grouping of shared knowledge, including possible emerging abilities |
| Asset | Retained bytes such as an image, document or attachment |

Stable record identities have revisions. Current understanding can change while original evidence and earlier accessible revisions remain inspectable. Repeated summaries do not become independent support. Deleted evidence is withheld from inspection and retrieval.

## How Ada finds useful context

Ada combines text search, eligible meaning-search results, scoped guidance, relationships and experience. Long sources enter prompts as exact UTF-16 passage ranges with their surrounding qualifications. The complete retained source remains available through paged inspection; truncation is explicit. It deduplicates by identity and provenance, retains known qualifications and contrary evidence, then lets the acting model select what applies. The selection records purpose, gaps and unresolved reviews.

**Text search** matches words and indexed source text. It works without paid embeddings. **Meaning search** uses embeddings to find related wording, so "renewal deadline" can lead to a source phrased differently. It is one retrieval method, not the entire memory system. `text-embedding-3-small` is the separately configured embedding model candidate. It does not answer chat and its calls have separate accounting.

Embedding generations never mix. Only valid vectors for the current source revision and selected generation participate. Partial indexing can still provide useful results, but the interface does not call incomplete coverage complete. Enabling or rebuilding embeddings requires an explicitly configured route.

A separate context assembler was compared with acting-model selection. The latter remains the default; the recorded comparison did not establish a quality benefit sufficient to add another model pass.

Discovery, selection and dispatch checks are separate stages. Search ranks reference candidates, expands required qualifications and original evidence, then loads the offered records. The acting model selects their exact revisions. Before an action, Ada checks those identities, dependencies and pending changes in one transaction. It does not repeat ranked retrieval or reload complete source bodies just to validate an action.

Ordinary search starts with representatives from shared source ancestry. Two interpretations of one source can contain different facts, so omitted hits remain discoverable through specific searches, exact IDs and paged connections. Coverage records this filtering explicitly. Instructions, direct references and required qualifications bypass the representative limit. A shortened prompt never deletes the retained original or makes a preview authoritative. The [retrieval and context investigation](../research/harness-efficiency-pipelines-2026-10-09.md) records the implementation, scaling checks and remaining costs.

## Inspect without becoming the memory administrator

Open **Memory** to browse or search. The list loads 40 short summaries per page. Previous and Next replace the visible page; opening a record fetches its full details. Conversation events do not reload the list. Use Refresh memory to see new records. Asset details include Show in Explorer for the stored local copy. Read the record first. Its disclosures show revisions, provenance, processing and optional connections. You do not need to inspect the graph in normal conversation.

Processing distinguishes original retention, interpretation/review, text-search availability and current-generation meaning indexing. The Imports disclosure reports source and byte progress. Import completion alone does not establish interpretation or embedding completion.

Connected knowledge search loads twenty summaries per page. An ability inspection lists its cited experiences and evidence in pages of twelve. Overlapping groups show shared members. These connections do not prove competence. A group may overlap others and share records. Topic density is different from demonstrated ability.

## Why a relationship view can be empty

A relationship is a retained interpretation with a meaning, participants, scope and evidence. Ordinary `derived_from`, `outcome` and `related` links connect sources, interpretations and tasks without creating that semantic relationship record. Explore connections shows the retained neighborhood; it does not infer new relationships from visual proximity.

The October 9 read-only owner audit found no relationship records. Earlier completed reviews had mainly kept the original evidence and made no changes. Search and graph presentation were working, and no proposed relationship had failed storage validation. One model incorrectly claimed that no write tool was available, despite its actual offer including the write tools. An empty view therefore reflected retained review decisions, including an outcome-quality problem, rather than a hidden graph or lost relationship writes. See the [relationship audit](../research/memory-relationships-audit-2026-10-09.md).

Controlled reviews later used synthetic evidence in disposable homes. Codex 6.1 Sol connected two preferences for the same report, preserved uncertainty about a possible cause and declined to count copied notes as independent corroboration. The final native-tool recheck retained exact evidence without a rejected write. Those results qualify the measured path; they did not add relationships to owner memory or prove that every future review will identify a useful connection. The [quality report](../research/memory-review-quality-2026-10-09.md) records receipts, corrections and latency.

## Learning and emerging skills

Say what helped, what failed and in which context, even if the feedback comes later. Ada can inspect the earlier experience and revise the addressed choice or combination. Other choices remain unassessed. Frequency is exposure, not approval, and missing feedback is unknown.

An activation is the selection for one task. Ending it does not delete its underlying knowledge. Groups and relationships can remain useful and evolve; they are not permanent instruction bundles that override newer owner evidence.

Requested consolidation combines compatible interpretations while retaining shared sources and qualifications. Originals remain inspectable as superseded revisions. Undo creates current revisions from retained originals only when the expected revisions still match. It does not rewind unrelated newer learning.

Ask, for example: "Review the notes I imported, identify conflicting preferences and consolidate only genuine duplicates." Ada can finish review without inventing a new interpretation for every source. Automatic review runs on new imports, revised sources, feedback and recorded outcomes. By default it examines up to eight records per batch, waits at least two minutes between batches and thirty seconds after your last message, and yields to foreground chat and owner tasks. It can revise interpretations, relationships and consolidation while preserving sources. It cannot run shell commands or other external actions. Each batch has a sixteen-call allowance, including retries. A blocked review shows its reason and needs explicit continuation or Stop unless selecting a different model resolves a provider-route block; it does not keep retrying forever. Continuing grants another allowance. Open Memory review to inspect, pause or continue it. New owner notes also enter the review queue. The Memory review settings show the cadence, queue, usage and controls. You can change intervals and limits there.

Automatic review follows your selected model. Changing the selected model, or changing the actual local model or server under the local entry, interrupts its current inference and waits for provider and tool settlement before rebuilding context on the new route. The same batch keeps its evidence, retained operations and used call allowance. Changing only context size or output settings keeps the provider transcript. A paused, stopped or disabled review stays that way; changing models does not grant more calls or answer an outstanding question. Provider-route blocks can resume on a different selected model. Other blocked work keeps its recovery action. Ada never loads a local model automatically: if you select a local model, load it manually first.

On its first idle check, automatic review samples current retained evidence. It then revisits a bounded rotating sample daily, including retained task experiences. This does not drain the whole historical backlog. Repeated review is not new evidence and cannot establish success or increase confidence. Ask for an explicit broader review when needed.

There is no target relationship count. A useful connection needs exact original evidence and a reason to retain it. Shared timing does not establish causation, participant links do not replace source evidence, and copied passages do not become independent support. Reviews may finish with no changes. Foreground work can delay the next batch beyond the displayed daily revisit deadline.

Useful review findings appear in chat with an **Evidence** action and a desktop notification. Ada can point out a contradiction, ask about a connection, or suggest an idea supported by retained records. Routine review stays quiet. Dismissing a finding hides it without deleting its evidence; changing or deleting that evidence invalidates stale findings.

## Importing existing material

Ask Ada to import an identified file. Task tools operate in their workspace; Ada may need to copy or fetch the source through an authorized task first. Supported native intake includes exact text and structured JSONL. The Discord preparation tool normalizes exported messages while retaining original export bytes, author/time/order and attachment availability. It does not log in to Discord or scrape your account.

PDF extraction retains document and page evidence. Scanned pages can be rendered for a vision model. Empty extraction is not proof of empty content. Missing or remote attachments remain explicit; parsing does not pretend to have downloaded them.

Retries resume committed batches. Each page commits its sources, text-search projection and resume cursor together, even without an embedding model. Import completion does not mean that interpretation or meaning indexing has finished. Stable external IDs identify a source; identical text alone does not merge distinct occurrences. A changed export can revise an existing source without overwriting its earlier evidence.

## Deletion and backups

Permanent deletion follows explicit derivative and task-context references. It clears affected content, cached selections, searchable copies and managed files, and prevents old receipts or late results from restoring the text. Unrelated original sources remain. Ada can form a fresh interpretation from surviving evidence rather than revive an erased combined interpretation.

Cleanup includes affected task workspaces and compiled toolkit copies. Ada waits for an interrupted process to release its files before reporting deletion complete. On restart, it checks retained Windows jobs before cleanup; an unknown external result stays unknown.

Local cleanup may need a retry. Older checkpoints, original files outside Ada and provider retention are separate copies. Recovery identifies checkpoints containing erased records; deleting live memory is not universal remote erasure. Restoring a checkpoint preserves current deletion markers.
