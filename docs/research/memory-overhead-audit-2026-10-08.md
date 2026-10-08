# Memory overhead audit

This is a source review of indexing, retrieval, review scheduling and public review state. It is not a large-corpus benchmark or proof of long-term memory quality.

## Fixed public payload overhead

`MemoryReviewJobs.state()` returned complete task continuations for up to 20 jobs. The review panel polls every five seconds while mounted. It only reads the final summary from that continuation, but each refresh transferred retained model messages and tool results as well.

Review lists now use the shared `presentTask()` projection from `work/presentation.ts`, which exposes outcome summaries, files and public controls while omitting model context. Task identities, control revisions, route, status and intent stay intact. Canonical continuations still retain their messages and result details. A regression fixture stores a large tool result, checks that the list omits it and confirms the canonical task is unchanged.

## Existing bounds and reuse

- Lexical projections synchronize only records changed after the stored coverage sequence. They are rebuildable derivatives of revisioned evidence.
- Indexing plans segment four sources at a time and prepare up to 32 segments within the embedding token budget. Results commit only when the original revision and content hash remain current.
- Query embeddings reuse a persistent generation-and-content cache. Concurrent identical queries share an in-flight request, and cancelling one caller does not cancel other callers.
- Failed paid embedding jobs remain recorded until explicit retry. This prevents an unavailable embedding provider from causing repeated background charges. Query failures follow the same policy and Retry clears those failed cache entries.
- Review polling runs every five seconds and reads only a bounded sequence window. Quiet-time deadlines, owner-work priority, one active review and the per-review model-call budget constrain inference. Generated review changes are excluded as new triggers, preventing a direct self-review loop.
- Deletion removes derived source vectors and clears the query-vector cache. Canonical deletion authority is checked separately from stale search projections.

Evidence is in `knowledge/search.ts`, `indexer.ts`, `index-store.ts`, `review-policy.ts`, `review-jobs.ts` and `deletion.ts`.

## Scaling limits that remain

`KnowledgeSearch.query()` reads all eligible identities, fetches all lexical matches before diversification, and performs exact cosine search over indexed records for every embedded query segment. This matches ADR 0001's initial correctness reference. It will become slower with a large corpus. Measure candidate counts, search latency and database-worker occupancy before choosing an approximate index or limiting candidate collection.

Evidence, challenge and qualification expansion can exceed `policy.related`. That limit applies to optional neighbors, while the earlier traversal preserves required evidence paths. A dense relationship graph can therefore produce a large internal result even when the model later receives a bounded preview. A future bounded traversal must preserve explicit coverage gaps and required evidence, rather than silently cutting qualifications.

Successful query embeddings have no age or size eviction policy. Unique queries accumulate until erasure clears the cache. Because these vectors are derived data, a byte-bounded cache could reclaim them without deleting source evidence, at the cost of paying to embed evicted queries again.

Text segmentation and embedding validation each create and terminate a worker. This protects HTTP and persistence controls from tokenization work, but short frequent queries pay worker startup costs. A bounded reusable worker pool is a possible optimization after measurement, with cancellation and shutdown tests.

Review lists still carry bounded seed previews and task goals. The continuation projection removes the largest unnecessary history, but a dedicated review-summary contract could remove duplicated seed text if measured payloads justify it.

No owner state was changed and no real inference was run for this audit.
