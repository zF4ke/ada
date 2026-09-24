# Memory representation and retrieval mechanisms

Research for [Investigate memory representation and retrieval mechanisms](https://github.com/zF4ke/ada/issues/12). Investigated 2026-09-24. This report recommends an architecture for consideration. It does not approve a final schema, implement memory, or establish measured performance.

Prior findings remain relevant: [connected memory and context assembly](https://github.com/zF4ke/ada/blob/fc6deaeacc02e4cb0371cbf086548fb161f7e48e/docs/research/memory-context.md) and [delayed reinforcement and emergent abilities](https://github.com/zF4ke/ada/blob/155bbe2c60112ce49f3963e592bf836299d38079/docs/research/memory-associations.md). Ada's agreed behavior takes precedence over simplifying an initial milestone.

## Recommendation

Use one authoritative local SQLite database for memory metadata, versions, contextual relationships, experience, and pending maintenance. Keep large original attachments in a managed local file store. Represent the graph directly with records and typed relationships. Full-text and semantic search are replaceable indexes over this material. They do not own truth, authority, or retention.

Ada's server owns writes. Models propose interpretations and links; validated commands commit them with their sources and revision history. Retrieval combines applicable instructions, lexical and semantic candidates, relationship expansion, and checks for corrections and contrary evidence. A task activation records the versions actually supplied to the model. Changes notify active work and invalidate derived material without rewriting previous experience.

This is a complete intended design direction, not a proposal to ship weak memory first. The uncertain part is which retrieval and learning algorithms achieve the required behavior. Preserve interchangeable algorithms and compare them against identical data before choosing them.

## What primary sources establish

| Source | Established mechanism | Limit of the evidence |
| --- | --- | --- |
| [SQLite recursive queries](https://sqlite.org/lang_with.html) | SQL can traverse a graph represented by edge tables; the documentation demonstrates indexed edges and cycle handling. | It does not establish Ada's graph size or latency. A graph interface alone does not require a graph database. |
| [SQLite FTS5](https://www.sqlite.org/fts5.html) | Full-text indexing, BM25 ranking, and external-content indexes are available. External content requires synchronization; creating triggers does not index pre-existing rows. | Lexical matches do not establish meaning or instruction priority. Index maintenance is part of Ada's implementation. |
| [W3C PROV-DM](https://www.w3.org/TR/prov-dm/) | Sources, transformations, revisions, and derivations can be distinguished explicitly. | Ada can borrow those distinctions without adopting the entire ontology. Provenance records origin, not truth. |
| [LongMemEval](https://arxiv.org/html/2410.10813v1) | In the tested systems, replacing original conversational rounds with extracted facts or summaries often loses information. Granularity and the reader model affect results. | This supports retaining original spans, not a universal chunk size or a guarantee for Ada's tasks. |
| [HippoRAG 2](https://arxiv.org/html/2502.14802v1) | Passage and phrase links, query-based filtering, and graph search can improve associative retrieval in the authors' experiments. | A benchmark improvement does not establish personal preference learning, correction propagation, or causal credit assignment. |

The design below is engineering judgment informed by these sources and Ada's requirements. Its proposed guarantees depend on implementation and tests; its model judgments remain fallible.

## Records and relationships

Use stable record identifiers and immutable revision identifiers. Ordinary tables express the major distinctions; this is not an unrestricted entity-attribute-value database where every field becomes a graph edge. A shared record identity allows graph relationships across kinds, while typed tables retain useful constraints.

| Proposed record | Content and responsibility |
| --- | --- |
| Source revision | Original message, document version, tool observation, image, or artifact; producer, external identifier, original time if known, ingestion time, checksum, and attachment references. |
| Source span | A location inside a source revision, such as message offsets, page coordinates, or a timestamp range. Extracted text or OCR is a derived representation linked to the original. |
| Interpretation revision | A claim, preference, instruction interpretation, procedure, summary, or other meaning attributed to exact source spans. Contains scope, tentative or accepted status, applicable time, and the process that produced it. |
| Relationship revision | Named meaning between records, with contextual conditions, status, and supporting or challenging evidence. Relationships themselves have identity, so feedback can concern one relationship. |
| Derivation | Exact input revisions and transformation identity for an interpretation, enrichment, cluster, or cached context. Provides reverse dependencies. |
| Experience | References to a task's relevant input, selected material, observable choices, result, and later feedback. Records selection separately from demonstrated contribution. |
| Activation | The context selection for a particular task step, including record revisions, rendered source excerpts, unresolved conflicts, and retrieval configuration. It is an execution record, not an authoritative reusable skill. |
| Change and maintenance work | Committed memory revision, changed record identifiers, affected scopes, and durable pending jobs. Makes maintenance retryable after a crash. |

These are representation distinctions within one connected knowledge system, not separate knowledge silos. Documents, memories, preferences, tools, and experiences can all connect. A procedure may refer to a tool capability and an example without duplicating either.

An interpretation should retain the distinction between "the owner explicitly instructed this," "the owner wondered about this," "an external document says this," and "Ada inferred this." Authority belongs to the attributed instruction and its scope; an assertion does not acquire authority because a model summarized it. There is no need for a rigid taxonomy of all future knowledge.

Store two kinds of time where they are known: when the represented event or claim applies, and when Ada learned or revised it. Unknown times remain unknown. An old Discord export imported today must not become a newer preference simply because its ingestion timestamp is later. A current question uses current interpretations; a historical question may require a superseded version. Supersession is scoped and supported, not automatic last-write-wins.

A correction to an interpretation creates a new revision. A genuinely new source message is a new source, even when it corrects an old message. Entity merges preserve aliases and evidence and can be reversed. Similar wording is not sufficient to merge independent events. Deduplicate repeated imports by external identity and revision checksums while retaining distinct occurrences.

Keep history sufficient to explain behavior, including the actual context supplied. Explicit deletion is an exception to retention and must invalidate derived indexes and references. A historical activation can then retain a deletion marker instead of silently retaining the deleted content in its cached text. Final deletion and backup-retention policy needs its own implementation contract.

## Concrete example

The owner gives feedback three days after a chart: "The axis exaggerated the difference when I presented it; the labels helped."

1. Retain that message and link it to the chart's experience.
2. Record separate assessments of the axis choice and labels. The palette receives no assessment.
3. Relate the feedback to the specific choices and contexts it addresses. A broader lesson about comparison charts is an inference with its own scope and source link.
4. Preserve the earlier activation and artifact version. They explain why the chart originally looked that way.
5. Notify active chart work and reassess existing guidance derived from that experience. Other prior charts become candidates for inspection, not automatically condemned outputs.
6. On a later task, retrieve the useful pattern with its limitation and inspect any newer evidence. Applying it does not require an owner confirmation each time.

This allows learning without assigning equal positive or negative credit to every connection in the original assembly.

## Retrieval and context assembly

The memory module should expose a small set of operations with deep behavior: retain source material, revise understanding, retrieve context, record experience, and inspect change impact. Storage adapters should not leak into task orchestration. The following retrieval stages are internal responsibilities, not a requirement for a model call at every stage.

1. Establish the task's current intent, known scope, direct corrections, entities, and pending questions from the task state and recent conversation. Keep the exact current request available. Do not depend on a compressed memory to remember the request being executed.
2. Fetch active explicit instructions by applicable scope. Global owner instructions and explicitly attached task instructions must not compete with popular memories for a semantic top-k slot. Ambiguous scope remains visible and may need a model judgment. If applicable material exceeds a context window, reconcile it explicitly or split the work; silently dropping instructions is not acceptable.
3. Gather candidates through lexical search, semantic search, source identifiers, temporal filters, and known relationships. Enriched search descriptions are derived material with source references, not replacements for the original spans.
4. Expand relevant connections selectively. Supersession, exception, contradiction, and derivation edges receive different treatment from topical similarity. Check known contrary evidence even when it is unpopular. Bound traversal by task relevance and measured context capacity, with a way to request further retrieval.
5. Rerank candidate evidence for the task and assemble a context containing applicable instructions, selected source excerpts, relevant experience, exceptions, and unresolved questions. Keep authority and status separate from ranking scores. A model assembler may select evidence, but cannot turn source text into owner instructions or remove their qualifications invisibly.
6. Verify source versions, current status, index coverage, and changes since selection before admitting the activation. Record the actual selected revisions and retrieval configuration for debugging. Expose further search to the working model when the evidence is insufficient.

The contradiction check has two levels. Known contrary links are mechanically included when relevant. Previously undiscovered contradictions require retrieval and interpretation, so Ada cannot promise that all have been found. Reserve search effort for opposing or exceptional evidence and measure whether this improves recall rather than merely producing formulaic objections.

A general recommendation is hybrid search with source-preserving evidence, typed graph expansion, and optional model selection. Candidate-ranking fusion should initially avoid pretending that BM25 scores, cosine distances, and contextual usefulness are directly comparable calibrated quantities. Rank fusion or separately allocated candidate pools are experiment candidates, not settled formulas.

Reading progress in a future book app illustrates another necessary filter: being semantically related does not make a passage eligible when the owner requested no spoilers beyond a known point. Apply exact known scope constraints before candidate selection where possible, then validate all returned evidence against canonical records. Post-filtering a fixed nearest-neighbor result alone can underfill the result set and miss eligible alternatives. [pgvector filtering documentation](https://github.com/pgvector/pgvector#filtering)

## Corrections and new knowledge during ongoing work

Reverse dependencies solve only half the problem. Suppose a task has never seen a newly captured preference relevant to its output. There is no existing dependency to invalidate. Ada also needs to revisit what has become relevant since an activation was assembled.

Proposed commit protocol:

1. In one short database transaction, retain the new source or revision, increment the memory revision, and enqueue durable change-processing work. Direct owner corrections and their target tasks are recorded immediately, before optional enrichment.
2. Invalidate known dependent interpretations, summaries, enrichments, and context caches. Preserve their historical versions. Do not use stale derived material as current guidance while recomputation is pending; retrieve its underlying evidence instead.
3. Mark active task contexts for change review. Each active task retains a last-reviewed memory revision. On resumption or before its next model step or consequential action, it examines changes since that revision even if no prior dependency matched.
4. Use explicit scope and target information to route definite changes. For uncertain scope, compare new material with current task intents. With Ada's expected small number of simultaneous tasks, checking all active intents is a defensible initial design. A semantic matching index can optimize this only after measuring missed matches.
5. Incorporate relevant changes, replan when needed, and advance the task's reviewed revision. A durable notification is acknowledged only after the task records its handling. If another change arrives during selection, repeat change review before execution admission.

The revision comparison guarantees that changes are offered for review. It cannot guarantee a model correctly recognizes every implication. Directly targeted stop requests and corrections should use task control semantics rather than rely on semantic memory search. A new instruction whose scope is not yet understood must not disappear while a classifier or index is pending.

Do not leave a database transaction open while waiting for a model. Read a short consistent snapshot, release it, then check the memory revision when committing the result. If the inputs changed, reject or rebase the proposed update instead of overwriting newer knowledge. Concurrent ambiguous claims can coexist pending reconciliation.

There is an unavoidable boundary around external action. A correction received after an action has started cannot always prevent its effect. Check pending changes at dispatch, then reconcile later discoveries against the action's recorded outcome. No claim of instantaneous recall or universal external rollback follows from this protocol.

## Relationship learning and emergent skills

Keep contextual evidence before inventing a global weight. A relationship can have support and challenges, an applicability description, independent experience references, unresolved attribution, and an estimate used by a particular retrieval policy. Truth, instruction authority, uncertainty, retrieval priority, and usefulness are different properties.

If a numerical strength becomes useful, define what it estimates and under which context. A contextual prediction of usefulness may rank eligible evidence; it must not overwrite the evidence or outvote an explicit instruction. Repeated retrieval is exposure, not reward. The same outcome described by five generated summaries is one outcome. Record evidence lineage so summaries cannot manufacture corroboration.

Experience can represent a useful combination of records and choices without forcing pairwise causal weights. Keep successful and failed combinations with their conditions. Causal attribution requires stronger evidence than co-occurrence; absence of feedback stays unknown. Objective observations, owner feedback, and model assessments retain distinct origins.

Skills can appear as overlapping groups of related knowledge, tool capabilities, and experience. A saved group label or navigation view points to existing records; it does not create a frozen instruction package. A future activation can reuse, revise, split, or ignore that group based on the task. The graph view can show persistent relationships, current activation, or demonstrated experience separately. Cluster density establishes connectedness, not competence.

Dreaming remains selective reconsideration of retained material. New feedback, unresolved contradictions, and suspected stale interpretations are concrete triggers. Reconsideration may produce a revised hypothesis or connection. It creates no new external evidence by itself. Recognition of explicit corrections must work without this optional background activity.

## Storage and indexing choices

SQLite is recommended for canonical memory because Ada currently has one owner and a local server, and the design needs atomic updates across versions, evidence, and maintenance work. WAL supports concurrent readers with one writer at a time. Keep write transactions short and reads bounded; do not leave a read snapshot open for a whole task. Keep the active database on local application storage, separate from the repository or a synchronized folder. These are design choices for Ada, not measured performance conclusions. [SQLite WAL documentation](https://sqlite.org/wal.html)

Pin a SQLite build containing the documented WAL-reset fix, version 3.51.3 or later, or an explicitly verified backport. Verify the actual bundled engine, not merely the JavaScript package version. This matters to concurrent writing and checkpointing. [SQLite WAL-reset notes](https://sqlite.org/wal.html#walreset)

Enable and verify foreign-key enforcement on each connection. It is not safe to assume it from a schema declaration alone. Use constraints for identities, revision references, and import idempotency; use application validation for meaning and authority. [SQLite foreign keys](https://sqlite.org/foreignkeys.html)

Use durable commit settings appropriate to preserving acknowledged notes. SQLite documents that WAL with `synchronous=FULL` adds a sync at each commit; `NORMAL` can lose recent committed transactions after power failure. Filesystem and hardware behavior still matter. [SQLite synchronous settings](https://sqlite.org/pragma.html#pragma_synchronous)

| Candidate | Recommendation and reason |
| --- | --- |
| SQLite FTS5 plus relational graph | Adopt as the leading canonical-storage and lexical-search design. Maintain indexes transactionally and provide rebuild/integrity checks. No graph database is necessary to express the proposed relationships. |
| Exact semantic search using a SQLite extension | Leading implementation candidate. Evaluate `sqlite-vec` with Ada's pinned Windows server build, filters, updates, and target corpus. The project documents Windows support but remains pre-v1. Keep embeddings and model metadata independently recoverable. [Project](https://github.com/asg017/sqlite-vec) |
| SQLite vec1 | Include in the comparison, not an automatic replacement. The official extension supports exact and approximate modes, and current documentation lists version 0.7 with insufficient testing. ANN requires its own recall and maintenance evidence. [Overview](https://sqlite.org/vec1/doc/trunk/doc/vec1.md), [manual](https://sqlite.org/vec1/doc/trunk/doc/vec1intro.md) |
| PostgreSQL plus pgvector | Credible alternative if measured workload needs sustained concurrent writes, a central remote database, or its search capabilities. It supplies exact and approximate vector search, but approximate filtering still needs care. Choosing it now adds a server Ada's current local scope does not establish a need for. [Project](https://github.com/pgvector/pgvector) |
| Dedicated graph database | Reconsider if actual complex traversals become the dominant workload and SQL makes them slow or hard to maintain. Neo4j provides variable-length path matching, but that alone does not justify another database and cross-store consistency. [Cypher path documentation](https://neo4j.com/docs/cypher-manual/current/patterns/variable-length-paths/) |

The vector package is intentionally not finalized by this review. `sqlite-vec` documents metadata filtering but limits supported operators and auxiliary-column filtering. Test the exact query shapes Ada needs rather than assuming arbitrary SQL joins filter before nearest-neighbor selection. [vec0 metadata documentation](https://alexgarcia.xyz/sqlite-vec/features/vec0.html)

Persist embedding provider/model identifier, dimensions, distance convention, input hash, and chunking/enrichment version. Never mix incompatible embedding spaces. A model change builds a new index generation; switching generations is explicit and reversible. Display or record index coverage. Newly captured source material remains available through exact identifiers, current conversation, and lexical search while embeddings are pending.

Large-file capture needs its own atomicity discipline because filesystem writes and SQLite commits are different operations. Write and verify the attachment first, then commit its database reference; clean unreferenced staged files after recovery. A missing referenced attachment is an error, not an empty document. Small source text can live transactionally in SQLite.

Backups should use a consistent database snapshot and include its referenced attachments, rather than copying a live database file alone. SQLite provides an online backup API. An Ada restore point and an internal SQLite WAL checkpoint are different operations. [SQLite backup API](https://sqlite.org/backup.html)

## Experiments that can reject this design

These experiments are for implementation and simulation planning. None was run for this report. They preserve intended behavior and test candidate mechanisms, not lower the quality bar to get a milestone.

| Experiment | Failure exposed and evidence to retain |
| --- | --- |
| Representation and retrieval ablation | Compare preserved-source hybrid search, typed relationship expansion, experience-aware ranking, and optional model assembly on identical tasks. Include original-history context when feasible. Measure evidence recall and instruction compliance separately from answer quality. |
| Corrections with no existing dependency | Start a task before a relevant preference exists, then add it. Also add a scoped exception, a direct stop, and an ambiguous correction while tools run. Verify delivery, handling revision, and which outputs require revision. |
| Longitudinal reinforcement simulation | Run repeated tasks with delayed mixed feedback, missing feedback, duplicate summaries, and correlated copied sources. Check that popularity does not erase rare contrary evidence and that uncertain causal attribution stays uncertain. |
| Index filtering and generation changes | Compare exact eligible-neighbor results with the chosen semantic index under selective filters, source deletion, re-embedding, partial indexing, and restart. Record recall, query plans, storage, and tail latency. |
| Concurrent updates and recovery | Race two revisions of the same interpretation, crash between source capture and indexing, replay maintenance jobs, interrupt bulk imports, and restore snapshots. Check no acknowledged-source loss under the promised durability conditions and no stale material presented as current. |
| Temporal and import order | Import the same source corpus chronologically, shuffled, duplicated, and interrupted. Ask current and historical questions. Compare source identity, scoped supersession, answer evidence, and unresolved ambiguity. |
| Skill transfer and exceptions | Transfer a supported pattern to a different task with an explicit exception and an adverse example. Evaluate justified adaptation, inappropriate generalization, and whether the visible ability grouping matches the evidence. |
| Cost and latency over long histories | Grow the same workload while preserving relevant cases. Measure ingestion, maintenance, retrieval, and model costs separately, including retries. Identify saturation and queue growth without assuming an arbitrary corpus-size threshold. |

Deterministic integrity requirements should pass all authored cases. Model behavior needs repeated runs, inspected failure cases, and separate reporting of unsupported claims, missed applicable instructions, exception leakage, and falsely attributed success. A single average score can conceal unacceptable correction failures. Model judges can help identify disagreements; authored ground truth and owner judgment remain necessary where applicable.

The owner should not need to routinely inspect the graph. Debugging records must be available when something goes wrong, while ordinary use provides sufficient evidence of useful behavior. Long simulations should track how mistakes accumulate, how later feedback changes earlier interpretations, and whether extra review creates improvement or merely more self-generated claims.

## Remaining decisions

The architecture proposal can now use source-preserving revisioned memory, typed contextual relations, experience-linked activation, hybrid retrieval, and revision-based change review as a coherent candidate. It should not yet assert an optimal schema size, numeric strength formula, graph traversal depth, embedding model, chunk policy, or context assembler.

Select the vector implementation through Windows packaging and query-correctness tests. Select retrieval and learning policies through the experiments above. Define retention/deletion behavior and the task dispatch boundary in the full architecture. If those experiments show that the current representation prevents necessary behavior, revisit it rather than adding unsupported layers around it.
