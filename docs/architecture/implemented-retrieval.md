# Retrieval and working context

Ada retrieves candidates instead of sending every memory and source to every model call. The working model selects useful exact revisions, can inspect more evidence and retains unresolved gaps.

## Finding candidates

Lexical search uses a rebuildable FTS5 projection. Optional semantic search uses segments from one configured embedding generation. The generation fixes its model, dimensions, representation and normalization. Late or stale vectors cannot replace changed inputs.

Eligibility checks revision identity, deletion, inaccessible evidence, validity and explicit scope before ranking. Lexical and semantic pools retain distinct source lineages before repeated summaries. Instructions, direct references, their evidence and known qualifications receive explicit treatment rather than disappearing behind ordinary ranking limits.

Search reports coverage and missing references. No semantic match does not establish that no relevant knowledge exists. Lexical retrieval and exact source access remain available when embeddings are disabled or incomplete.

## Reading enough evidence

Candidate discovery returns references and short summaries. Longer sources expose exact passages with offsets and completeness metadata. Follow-up reads recover more original text; partial context never claims full source coverage. Selected passages retain their source revisions.

An activation records selected references, purposes and reviewed changes. Admission and final dispatch check current intent, selected evidence and pending obligations. Changed memory can require reconsideration of an unexecuted proposal. Already observed tool results remain observations.

## Compaction

Canonical conversation, sources and tool outcomes remain stored when working history is compacted. Summaries are continuity aids, not replacements for originals. Selected skill instructions and their exact references survive through durable task guidance. Native Codex threads are disposable inference caches and can use their supported working-history compaction.

Image inputs use image-aware accounting. Oversized reads need paging or a smaller requested result, not a fictional claim that the complete source was included. A hard provider limit still applies to the exact request.

Source: [search](../../apps/server/src/knowledge/search.ts), [candidate index](../../apps/server/src/knowledge/candidate-index.ts), [activation](../../apps/server/src/knowledge/activation.ts), [task context](../../apps/server/src/work/context.ts). See [knowledge records](implemented-knowledge.md) and [model access](implemented-model-access.md).
