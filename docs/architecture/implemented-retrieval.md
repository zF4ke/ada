# Retrieval implementation in progress

`KnowledgeSearch` implements candidate generation inside the private persistence worker. It is not yet connected to the acting model or final action admission. #25 remains open.

## Search and eligibility

A query updates a rebuildable FTS5 projection through a captured memory sequence, then reads candidates in the same transaction. Projection text comes from each record's typed content. Original source text remains canonical. Search terms are quoted individually; source wording cannot inject FTS operators. The [SQLite FTS5 documentation](https://www.sqlite.org/fts5.html) describes the tokenizer and ranking functions used here.

Exact semantic search applies cosine distance to vectors in one registered generation. The [sqlite-vec API](https://alexgarcia.xyz/sqlite-vec/api-reference.html) supplies the distance function. Generation metadata retains model, dimensions, input representation version, distance convention, and normalization. Vector writes require the current input hash, correct dimensions, finite values, and a nonzero direction. Max-scaled L2 normalization before float32 serialization prevents large or tiny magnitudes from producing invalid distances. A late embedding result cannot replace a changed record's vector. A different normalized result under an existing vector identity conflicts.

Candidate eligibility checks current revision identity, deletion, inaccessible linked records, and validity time before ranking. Exact and floating references propagate inaccessibility, including supporting quotations. Affected records remain withheld until their evidence can be reconsidered or regenerated. Explicit structured task or application exclusions apply when query context is known. Inferred scope and absent query context remain uncertain rather than becoming hard exclusions. Free-text scope still needs semantic interpretation. Embedding input selection uses the same eligibility checks.

Instructions and directly requested identities have a separate lookup path. Instructions remain subject to applicability review; retrieving one does not promote its interpretation to unquestionable authority. Their connected evidence and qualifications bypass ordinary candidate limits. The response records which instruction or direct reference required each connected record. Provenance follows the evidence direction, so sharing one original source does not make every derived interpretation mandatory.

Other candidates combine lexical and semantic rank with reciprocal rank fusion. Experience candidates have a separate pool, and typed links support another bounded expansion. Configuration and reasons accompany the result. Identity deduplication prevents repeated candidates; distinct source lineage accompanies each candidate so later selection can recognize shared evidence without erasing contradictory interpretations.

## Coverage and unfinished integration

Results include the memory sequence, lexical projection version, eligible and embedded counts, missing direct references, and whether a pass was limited. No vector result does not mean there is no relevant knowledge. The current projection indexes whole typed records; structured document chunking, long-source token handling, and an embedding worker remain unfinished. Tests inject fixture vectors through the same persistence interface and do not perform paid inference.

Candidate generation is only part of retrieval. Supersession-aware applicability, lineage-aware pool diversification, structured selection, exact historical evidence assembly, persisted activations, adaptive follow-up searches, and live embedding calls still need integration. Task execution does not yet consume this search result or enforce its knowledge watermark. Correction delivery and starvation checks remain required before acceptance.

## Current checks

Tests exercise rare instructions outside lexical candidate limits, direct qualifications, shared evidence without loss of distinct interpretations, obsolete FTS rows, validity windows, inaccessible evidence, incompatible generations, non-finite and zero vectors, current input hashes, and explicit versus inferred scope. These are mechanical checks. They do not measure relevance, instruction recall across long histories, interpretation quality, or task outcomes under correction races.
