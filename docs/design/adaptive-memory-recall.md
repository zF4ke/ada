# Adaptive memory recall

Implementation contract for Ada 0.16.0, 24 October 2026, tracked in [issue 116](https://github.com/zF4ke/ada/issues/116). Read the [memory guide](../guide/memory.md) for current behavior and the [answer comparison](../testing/adaptive-recall-answers.md) for measured results and limits. This design builds on the retrieval and evidence rules in ADRs [0001](../adr/0001-local-runtime-and-revisioned-state.md) and [0002](../adr/0002-model-calls-and-delegated-execution.md). Primary-source research is in the [research note](../research/adaptive-memory-recall-2026-10-24.md).

## The outcome

Ada should find the relevant parts of what the owner has told it, combine information across conversations, apply contextual corrections and explain material gaps. Routine conversation should remain cheap. A broader request should justify more search without loading the entire archive into every prompt.

Retaining everything and reading everything are different operations. Original evidence stays available. Retrieval controls what the model reads for this question, not what Ada is allowed to remember.

## Alternatives considered

| Approach | Benefit | Why it is not the default |
| --- | --- | --- |
| Put the entire archive into the prompt | No initial retrieval omission within the supplied archive | Repeated input cost, finite context and reading errors. A larger prompt does not prove comprehensive reasoning. |
| Ask a cheaper selector model before every answer | Can reduce the answering model's input | Adds a model call and latency. A mistaken exclusion hides evidence from the actor. Ada's earlier small comparison did not establish a speed advantage. |
| Build a full hierarchy of global graph summaries | Can help broad thematic synthesis | Maintenance costs and summary omissions. Global synthesis is unnecessary for a simple fact question. |
| Adapt existing hybrid retrieval to the question | Reuses Ada's current indexes and evidence checks; spends more only when needed | Needs explicit coverage handling and evaluation. This is the recommended approach. |

An optional reranker or richer hierarchy can be compared later. Neither should become an always-on dependency before showing a better quality/cost tradeoff. No local model is loaded automatically.

## What already works

Ada already retains originals, retrieves lexical and semantic matches, limits repeated source ancestry, follows a bounded relationship/group bridge, carries evidence references and supports additional history and memory lookups. It already caches successful query embeddings, projects context to a model budget and validates selected task evidence. These are foundations to preserve, not features to rebuild under another name.

The current [conversation bootstrap](../../apps/server/src/conversation/bootstrap.ts) requests memory retrieval for each incoming source. Current [context policy](../../apps/server/src/models/context-budget.ts) prefers up to 24K input tokens for ordinary conversation and limits bootstrap knowledge to 16 KiB before fitting. Those are limits, not measurements of typical use. The proposal below must be compared with actual baseline token and latency distributions.

## Recommended behavior

### Start with a small relevant working set

Keep the current message, applicable owner guidance, recent exchange and relevant ongoing work. Retrieve a compact shortlist using the existing lexical/semantic index, known entity aliases and useful dates. Return short passages and exact revision references rather than hydrating every candidate's full source.

An acknowledgment whose referent is already in the current exchange can avoid a fresh semantic request. A substantive memory question normally gets automatic hybrid retrieval before the first model response. Do not add a separate classifier call to make this decision, or use a brittle keyword rule that prevents the actor from searching. All inputs still get retained and applicable controls still apply.

The first search can read many indexed references locally without sending those references or source bodies to a model. Local search work, hydrated bytes and model input need separate budgets.

### Expand the unanswered parts

The acting model identifies which parts of the owner's question need evidence. If the initial material is sufficient, it answers. Otherwise it requests specific additional searches in one batch where possible, such as an alias, older conversation, contrasting event or source correction.

For a broad question, keep a small internal checklist of the requested facets and their supporting or conflicting evidence. For each facet, record supported, inferred, unresolved or not found. Follow promising relationship paths and source references instead of repeatedly searching the whole question verbatim. Do not stop merely because several plausible hits were found or the model reports confidence.

For example, "What have I said I want to change in Ada?" should search UI, memory, model routing, sync and computer-use evidence separately, check later reversals, then deduplicate overlapping requests. It should not return the first ten matches for the word Ada as though that were the complete set.

### Use groups and topic briefs for navigation

Dreaming can maintain a small number of useful groups and short topic briefs for recurring subjects. A brief identifies the relevant records, dates, unresolved disagreements and exact source revisions. It helps Ada decide which evidence to open. It does not replace the original or turn an inference into an owner instruction.

Build these incrementally while processing changed evidence, using existing review opportunities and call limits. Batch meaningful updates rather than calling a summarizer for every message. A brief is a rebuildable projection with dependency revisions, not a new authoritative memory kind. Invalidate it when its evidence changes or is erased. Direct search remains available while a brief is missing or stale; conversation must not wait for dreaming to finish.

Index aliases conservatively. Confirmed names can share an identity; uncertain identity matches remain search alternatives. Keep event date, capture date, revision date and validity distinct. A newer message can qualify one context without globally overriding every older fact.

### Reuse context and invalidate selectively

Carry forward the evidence still relevant to the current conversation or task, with only new or changed material added. Reuse existing query-vector and exact-passage caches. Cache reusable retrieval projections by query, scope, source dependencies and index generation.

Recheck selected revisions, deletion state and required corrections when using a cached result. Invalidate relevant dependencies rather than rebuilding every brief or discarding every conversation's context after an unrelated note. A topic change should drop irrelevant working evidence without deleting it from memory.

No age cutoff determines whether an original can be found. The last-five-task policy concerns automatic working-context inheritance, not access to older knowledge.

### Spend according to the request

These are initial tuning targets for additional memory input, not current settings or measured optima:

| Request | Initial target | Expansion policy |
| --- | --- | --- |
| Brief acknowledgment or local follow-up | 0–500 memory tokens | Use already available context; allow a lookup when the referent is unclear. |
| A particular remembered fact | 1K–3K memory tokens | One initial search, then a targeted follow-up if needed. |
| A question joining several conversations | 3K–8K memory tokens | Batch facet searches and fetch the passages needed to resolve them. |
| An explicitly comprehensive review | Several bounded pages within a task budget | Enumerate the requested scope and synthesize incrementally. Do not put the archive into one request. |

Applicable instructions and decisive qualifications must not disappear to meet a soft target. If their exact evidence cannot fit, retain an unresolved obligation, page it or stop with a specific limitation. Smaller context is not a success if it produces the wrong answer.

Track the total cost of the answer, including embedding requests, extra actor turns, retries, summary maintenance and provider cache billing. Avoid saving a small embedding request at the price of an unnecessary frontier-model planning turn. Defaults can vary by configured model and capabilities after comparison, without silently changing the owner's route or spending policy.

## One recall module for conversation and work

Put adaptation behind a small interface shared by conversation and tasks:

- `prepare` accepts the question, current scope, existing evidence references and budget. It returns compact candidate passages, applicable guidance and known gaps.
- `expand` accepts that receipt and batched unresolved evidence requests. It returns additional or revised evidence with cumulative budget and coverage information.

The implementation can use the existing candidate index, evidence expansion and activation validator. Callers should not each assemble their own topic cache, alias rules or retry loop. A receipt identifies exact source revisions and offsets, retrieval reasons, required qualifications, inspected scope and remaining omissions. Authoritative task dispatch continues through the current validator. Reply delivery should also detect relevant changed or erased evidence rather than delivering an invalid cached basis.

This does not require a graph database, another agent harness or another model daemon.

## Honest coverage and visible use

Distinguish indexed from unindexed, retrieved from inspected, and inspected from actually used. A corpus being fully indexed does not prove all relevant evidence was found. A bounded search being complete does not prove semantic relevance was exhaustive.

For substantial memory answers, retain an inspectable receipt showing sources used, dates checked, known conflicting evidence and the reason search stopped. Surface a limitation in the answer when it could change the conclusion. Routine acknowledgments need no extra status paragraph. Existing selection counts can remain activity measures; quality comes from evaluated outcomes.

## Candidate implementation and evaluation

The implementation shares one recall service across conversation and task retrieval. It keeps exact revision references, batches facets, reuses query vectors, retries transient query failures within limits and resumes successful embedding segments after interruption. A hard hydration allowance checks canonical text before reading it. Required evidence which does not fit remains an explicit obligation, and the affected claim is withheld. A withheld instruction keeps its own exact unread obligation, so the same budget omission does not repeatedly invalidate a reply.

Each receipt records the exact unread dependencies observed during retrieval. Saving preserves that snapshot across concurrent revisions, including changes to a record's scope or kind. Erasure removes dependent receipts. References already unavailable during lookup remain explicit gaps. Reply and task completion validate relevant evidence again inside their commit transaction.

Receipts distinguish retrieved candidates, passages delivered after context fitting, explicit inspections and actor-declared use. The quiet Memory used action opens the retained receipt and exact source revisions. Capture, event, selected revision and validity dates remain separate. Prepared evidence bytes describe the compact retrieval result; provider accounting measures the complete model request. Neither number is a count of the whole archive.

The reproducible comparison is `node dist/tests/evaluate-adaptive-recall.cjs` after building. It uses five seeded synthetic histories, fixed facet requests, lexical fallback and the same 8K estimated input allowance. It does not call a model or an embedding provider, use the owner's database, or measure answer reasoning.

| Variant | Required evidence found | Mean estimated memory tokens | Mean searches | Brief storage |
| --- | --- | --- | --- | --- |
| Original single-query retrieval | 62.5% | About 7,972 | 1 | None |
| Adaptive facet retrieval | 100% | 2,294 | 5 | None |
| Adaptive retrieval with brief maintenance | 100% | 4,594 | 10 | 4,467 bytes |

These retrieval results support the direct adaptive path for this fixture. A separate [same-route answer comparison](../testing/adaptive-recall-answers.md) evaluates held-out synthetic histories, model-selected searches, answer completeness, unsupported claims, deletion safety and reported model usage. All six answers passed their independent rubrics. Adaptation used about 12% fewer input tokens overall but was slightly slower and made more searches. Neither result establishes general provider savings or real-world latency. Brief maintenance costs are included in its retrieval totals. Topic briefs remain opt-in through `search_knowledge.topic`, with exact passages and evidence/provenance dependencies. Erasure removes the projection even when only its originating question was erased. Ordinary search does not maintain them.

Regression checks cover contextual corrections, rare qualifications, aliases, old evidence, unknown answers, cancellation, semantic failure, interrupted embeddings, actual delivery, application scope, stale/deleted evidence and topic provenance. Native checks cover the receipt reader at 460px and 760px, keyboard/focus behavior, reconnection and failure states. Release installation and the final independent review are tracked by [issue 117](https://github.com/zF4ke/ada/issues/117).

## Delivery order and acceptance

1. **Establish the baseline and fix recovery.** Measure the current pipeline. Treat the previously observed aborted batches and failed query as retained diagnostic evidence, not proof of missing source data. The current query cache can retain a transport error and immediately return it again until explicit retry. Add bounded automatic recovery for transient failures and clean cancellation, without repeating successful embeddings or retrying authentication failures indefinitely.
2. **Add adaptive retrieval without topic summaries first.** Reuse compact candidates, current context and batched expansion. Compare against the same cases and model route. This isolates the value of adaptation from summary generation.
3. **Test topic briefs only where they help.** Add dependency tracking and update batching for recurring broad subjects. Keep the simpler version if briefs do not improve the measured tradeoff.
4. **Expose evidence receipts and ship after evaluation.** Verify the complete route, including interruption, deletion, new corrections, provider failure and narrow/normal UI behavior if UI is added.

Use held-out histories with old facts, aliases, multi-session reasoning, later contextual corrections, rare exceptions, duplicate summaries, misleading briefs, erased sources and unanswerable questions. Compare current retrieval, adaptive retrieval and adaptive retrieval with briefs. An evidence-only oracle separates failure to retrieve from failure to reason over correct evidence.

Freeze comparable cost/token budgets before judging candidates. Track critical correction/deletion failures separately from averages, required-evidence recall, unsupported claims, answer completeness, total model/embedding/maintenance cost and p50/p95 latency. Require a meaningful gain on multi-session questions at comparable total cost, while keeping short exchanges cheap. No numeric savings or completeness promise is justified before those results exist.

LongMemEval provides useful temporal, update, multi-session and abstention tests. Add Ada's own source authority, control and erasure cases. An opt-in private-history check can follow once synthetic evaluation passes. This proposal did not run live Ada model evaluations or submit owner-database records to an external provider.
