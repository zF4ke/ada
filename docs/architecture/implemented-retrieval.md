# Retrieval implementation in progress

`KnowledgeSearch` supplies candidates to the acting model. `KnowledgeContext` commits its selections and review of intervening changes. The work coordinator carries that activation into tool admission and rechecks it immediately before dispatch. #25 remains open for the remaining integration and quality evidence described below.

## Search and eligibility

A query updates a rebuildable FTS5 projection through a captured memory sequence, then reads candidates in the same transaction. Projection text comes from each record's typed content. Original source text remains canonical. Search terms are quoted individually; source wording cannot inject FTS operators. The [SQLite FTS5 documentation](https://www.sqlite.org/fts5.html) describes the tokenizer and ranking functions used here.

Exact semantic search applies cosine distance to vectors in one registered generation. The [sqlite-vec API](https://alexgarcia.xyz/sqlite-vec/api-reference.html) supplies the distance function. Generation metadata retains model, dimensions, input representation version, distance convention, and normalization. Vector writes require the current input hash, correct dimensions, finite values, and a nonzero direction. Max-scaled L2 normalization before float32 serialization prevents large or tiny magnitudes from producing invalid distances. A late embedding result cannot replace a changed record's vector. A different normalized result under an existing vector identity conflicts.

Candidate eligibility checks current revision identity, deletion, inaccessible linked records, and validity time before ranking. Exact and floating references propagate inaccessibility, including supporting quotations. Affected records remain withheld until their evidence can be reconsidered or regenerated. Explicit structured task or application exclusions apply when query context is known. Inferred scope and absent query context remain uncertain rather than becoming hard exclusions. Free-text scope still needs semantic interpretation. Embedding input selection uses the same eligibility checks.

Instructions and directly requested identities have a separate lookup path. Instructions remain subject to applicability review; retrieving one does not promote its interpretation to unquestionable authority. Their connected evidence and qualifications bypass ordinary candidate limits. The response records which instruction or direct reference required each connected record. Provenance follows the evidence direction, so sharing one original source does not make every derived interpretation mandatory.

Other candidates combine lexical and semantic rank with reciprocal rank fusion. Experience candidates have a separate pool, and typed links support another bounded expansion. Configuration and reasons accompany the result. Identity deduplication prevents repeated candidates; distinct source lineage accompanies each candidate so later selection can recognize shared evidence without erasing contradictory interpretations.

## Coverage and unfinished integration

Results include the memory sequence, lexical projection version, eligible and embedded counts, missing direct references, and whether a pass was limited. No vector result does not mean there is no relevant knowledge. The current projection indexes whole typed records; structured document chunking, long-source token handling, and an embedding worker remain unfinished. Tests inject fixture vectors through the same persistence interface and do not perform paid inference.

Supersession-aware applicability, lineage-aware pool diversification, long-source assembly and live embedding calls remain unfinished. The acting-model path currently uses lexical search and connected evidence; the semantic index has fixture coverage but no indexing worker. A separately invoked assembler for comparative evaluation also remains pending. Continuous intake, contextual irrelevance and live model judgments need simulations before acceptance.

## Selection and correction delivery

Each context offer records the task goal, original owner source, task revision, current candidates, prior activation, and up to 64 pending memory changes. An offer has a stable identity. Further search creates another offer; original records and exact revisions remain inspectable. The model selects knowledge with short purposes and explains exclusions of instructions, direct references, and their required evidence. These are concise decisions, not private reasoning transcripts.

Selection checks task ownership, intervening owner controls, exact offered revisions, current eligibility, and complete review of the offered changes. The activation, selected references, relevance decisions and delivery acknowledgments commit together. Duplicate submission returns the same activation; a different decision under the same offer conflicts. Evidence assembly follows exact original source revisions. Selected evidence and cached offers become unavailable when their referenced material is deleted.

The task model receives the actual goal and original request separately from retained knowledge. It can call `search_knowledge`, `inspect_knowledge`, or `select_knowledge`. It must use knowledge tools separately from execution tools. A ready activation persists across steps. Empty knowledge needs no model selection call. Unknown applicability produces a task wait with the unresolved reason; it does not disappear behind a later review watermark.

Every coordinator-dispatched local tool operation records its activation identity. Both admission and the final dispatch check verify current task intent, selected revisions, accessible evidence, pending review obligations and intervening memory changes. If a correction arrives after inference, the old proposed action receives a context error and the next model turn reconsiders it. Already dispatched external effects remain observations and are not undone.

Change review advances through bounded batches while retaining unchanged selected revisions. The current implementation deliberately reviews pending changes conservatively. The burst-intake fixture verifies catch-up over multiple batches; it does not establish freedom from starvation under unlimited continuous intake. Readiness checks apply to the coordinator's local tools. Future adapters must supply the same context contract rather than bypass it.

## Current checks

Tests exercise rare instructions outside lexical candidate limits, qualifications, shared evidence, obsolete FTS rows, validity windows, inaccessible evidence, incompatible generations, vector magnitudes, input hashes, and explicit versus inferred scope. Activation tests cover atomic review, unresolved relevance, task ownership, newer controls, duplicate decisions, inaccessible cached offers, and bounded catch-up. A real task fixture injects an owner correction after inference and verifies that the old file write never dispatches and the final artifact uses the corrected value. These checks do not establish live relevance judgments or long-history instruction recall.
