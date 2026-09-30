# Implemented knowledge records

Ada retains original sources and derived understanding in one revisioned SQLite store. Conversation, task tools and bounded automatic reviews can propose typed revisions. Retrieval, delayed feedback, reversible consolidation and owner graph inspection are connected. Live semantic quality varies by route; the [critical evaluation report](../research/2026-09-30-critical-memory-evaluation.md) records successes and failures separately.

## Records and evidence

`KnowledgeStore` owns source capture, derived revisions, references, and change obligations. `knowledge/content.ts` validates typed statements, relationships, experiences, assets, and groups. Source capture uses a distinct interface so a model's proposed interpretation cannot declare itself an original owner message.

Sources preserve exact text and origin. Imported sources can carry an external namespace and identity. Repeating that identity with identical content reuses its revision. Changed content requires the current base revision; separate source identities remain separate occurrences even when their text matches. Arrival time and source occurrence time remain distinct.

Every derived record requires exact evidence revisions. Quoted spans must match the original text and stay within its UTF-16 offsets. Composite foreign keys reject a revision belonging to another record. Circular derivation is rejected. A relationship names at least two distinct participants, its meaning, context, and evidence status. Traversing derivation returns distinct original sources, so several interpretations of one source do not manufacture independent corroboration.

Instruction interpretations and explicit owner scope require direct, quoted owner evidence. Their stored origin remains inference. Reference checks cannot establish semantic faithfulness: an unrelated but real owner quote is still possible and must be addressed by model evaluation and authority review before activation. Imported instructions alone cannot satisfy the owner-evidence requirement.

Experiences refer to actual tasks and observed attempts belonging to those tasks. Pending or uncertain attempts cannot be represented as observed results. Attribution remains explicit and may be unresolved. A group's observed-ability marker needs referenced experience; that marker does not prove competence, causation, or transfer to another context.

## Atomic revisions

A batch checks expected base revisions, record kinds, validity intervals, and all references. New revisions, current pointers, review obligations, task delivery obligations, and the idempotent command receipt commit together. Any failure rolls back the entire batch. A stale writer must reconsider current understanding instead of silently replacing it.

Revising evidence creates review obligations for current dependent interpretations. Each change also creates pending delivery for existing nonterminal tasks. [Task context selection](implemented-retrieval.md) now reviews those deliveries and checks freshness at local-tool admission and dispatch. An unresolved review holds the affected task. Semantic review quality and throughput under continuous intake remain unproven.

Conversation interpretation can propose scoped statements and evidence-backed relationships in the same transaction as replies and task commands. A typed statement names its note consequence, replacing the provisional statement rather than duplicating it. Without typed interpretation, a note retains inference mode and unknown certainty. Tentative input cannot become an asserted statement or instruction through this assignment. Each proposed change must cite the current source; revisions preserve earlier evidence through explicit references. The model can search and inspect existing knowledge before deciding whether to create or revise it.

The task model can call `revise_knowledge` after selecting context. New records omit identities; existing records name their expected base revision. The server generates new revision identities. Dispatch, canonical changes, delivery obligations, and the tool outcome commit in one transaction. A failed outcome write rolls back the knowledge change, and repeating an observed operation returns its recorded outcome. This tool does not manufacture owner sources or bypass Stop. It runs alone so subsequent actions reconsider the resulting memory change.

## Assets and inspection

`KnowledgeAssets` writes content-addressed files under the local data directory. It stages bytes, flushes them, verifies the hash, renames the file, and verifies final bytes before registering the asset. A canonical asset revision requires that verified hash and byte count. Reads fail on missing or changed bytes. The asset adapter accepts buffers and streamed file snapshots. The [source importer](implemented-import.md) uses verified snapshots and durable batch cursors. Extraction, deletion closure, and recovery of orphaned staged files remain in #27.

The desktop's source icon opens an optional inspector. It shows the original source, current interpretations, uncertainty, quoted evidence, pending review, and handling errors. Escape closes the panel and restores focus. Dismissal remains independent of storage. Authenticated read endpoints expose source details, record revisions, paginated records, and revision history. There is no public generic knowledge-write endpoint.

## Verification and remaining acceptance

SQLite tests cover source identities, origin preservation, stale revisions, source bounds, invented references, circular derivation, shared lineage, transactional rollback, task delivery, experience ownership, verified assets, and missing files. Conversation tests verify that derived statements and their task consequences roll back together. Packaged desktop checks exercise the inspector with real stored source text and keyboard focus.

The inspector currently starts from conversation sources. Imported-source history browsing, coverage diagnostics, duplicate-relationship reconciliation, and model-in-the-loop validation are not complete. The model has a relationship-writing path, but useful automatic relationship generation still needs behavioral evidence. #24 stays open. No fixture score establishes the quality of Ada's understanding or memory retrieval.
