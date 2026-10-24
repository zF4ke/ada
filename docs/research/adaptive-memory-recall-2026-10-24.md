# Evidence for adaptive memory recall

Checked 24 October 2026. This note supports a proposal, not a shipped change. It reads primary research and public technical documentation. It used no owner-database records, live Ada model evaluations, local inference, installations or production changes.

## Recommendation

Give Ada a cheap first search and the ability to expand only the parts that remain unresolved. Keep originals authoritative, use short summaries as search aids, and make the search's scope and omissions inspectable. Let the acting model request further evidence as part of its normal turn. A separate retrieval-planning model should earn its additional cost in evaluation before becoming a default.

This is a design inference from the sources below. None demonstrates that Ada will recall every relevant fact or establishes a universal token budget.

## What Ada already has

The [October 9 audit](harness-efficiency-pipelines-2026-10-09.md#growing-memory-stores-need-reference-first-retrieval) already distinguishes candidate indexing, evidence expansion and transactional activation validation. It proposes exact references, small previews, source passages and independently checked qualifications. Its small acting-model versus assembler comparison does not justify adding a second default model. Do not present those ideas as newly discovered work.

Current [conversation bootstrap](../../apps/server/src/conversation/bootstrap.ts) searches memory for each incoming message. [Retrieval](../../apps/server/src/knowledge/search.ts) already combines lexical and semantic candidates, limits repeated source ancestry, follows bounded relationship/group bridges and retains required evidence. The next design problem is deciding how much search a question needs and measuring whether that search found enough, while avoiding unnecessary payloads and inference.

## What the primary sources support

**Adaptive-RAG, March 2024.** The paper compares no retrieval, one retrieval step and iterative retrieval, then learns a query-complexity classifier to choose among them. This supports varying retrieval effort with the request. Its experiments concern open-domain question answering, not changing personal records or Ada's authority rules. Copying its classifier would add a model and training burden. The transferable design is adaptive effort; a classifier is one implementation to test. [Paper](https://arxiv.org/html/2403.14403v2).

**LongMemEval, October 2024, revised March 2025.** Its 500 questions cover extraction, multi-session reasoning, temporal reasoning, knowledge updates and abstention. The authors examine indexing, retrieval and reading separately. Their useful interventions include smaller evidence units, fact-augmented retrieval keys and time-aware query expansion. This supports indexing aliases and contextual facts while keeping the original passage, and testing later corrections independently of simple fact recall. It does not make extracted facts a substitute for evidence or make recency equivalent to truth. [Paper](https://arxiv.org/html/2410.10813v2), [author-maintained benchmark](https://github.com/xiaowu0162/LongMemEval).

**RAPTOR, January 2024.** Recursive clustering and summaries allow searches at different levels of abstraction. Its document-question-answering experiments support testing summaries for broad thematic questions. The tree needs preprocessing and generated summaries can omit or distort detail. For Ada, a topic brief should point to member revisions and coverage dates, with an independent path to the original index. A full recursive hierarchy is not required to test whether a small number of useful topic briefs helps. [Paper](https://arxiv.org/html/2401.18059v1).

**Contextual Retrieval, September 2024.** Anthropic adds short chunk-specific context before lexical indexing and embedding. It reports improved recall in its evaluated corpora and describes preprocessing, caching and reranking costs. This supports testing contextual retrieval keys that resolve missing names or referents. The result does not establish the same improvement for personal chat, and reranking adds runtime work. Do not rerun full-document contextualization for every message. [Original experiment](https://www.anthropic.com/research/contextual-retrieval).

**GraphRAG documentation, accessed October 2026.** Local search starts from related entities, obtains connected text and relationships, then ranks a bounded context. Global search processes community reports through map and reduce steps; finer reports can require more model resources. This gives a useful distinction between questions about a particular person/project and an explicit whole-history synthesis. Running global synthesis on every ordinary reply would pay its broad-search cost even when no broad answer is needed. [Local search](https://microsoft.github.io/graphrag/query/local_search/), [global search](https://microsoft.github.io/graphrag/query/global_search/).

**Lost in the Middle, July 2023, revised November 2023.** Its tested models can miss relevant material depending on where it appears in long contexts. This is evidence against treating a larger prompt as sufficient proof of recall. It is not a measurement of the owner's current models. [Paper](https://arxiv.org/abs/2307.03172).

## Practical ingredients to test

These are proposed adaptations, not findings established by the papers:

- Keep the current source, current controls, applicable owner guidance and a small recent working context available. A cheap acknowledgment can avoid a new semantic request when its referent is already present. Do not skip source retention or applicable controls.
- Search compact references using lexical matches, semantic matches, known aliases, entity identity and relevant time ranges. Treat inferred time ranges and ambiguous names as search alternatives, not irreversible exclusions. Preserve retrieval without semantic access when that path fails.
- Fetch passages only for promising candidates and necessary supporting or contrary evidence. A relationship can bridge dissimilar wording; its existence does not prove either participant matters to this question.
- For a question with several parts, retain a small checklist of requested facts and the evidence found for each. Expand an unresolved part with a more specific query, adjacent conversation, another date range or a connected record. Model confidence alone must not declare coverage complete.
- Use a short, dependency-tracked topic brief to navigate broad questions. Rebuild only affected briefs when their source revisions change. Mark a brief stale immediately when its dependencies change, and retain a direct-search fallback when it is absent or misleading.
- Cache retrieval projections and query embeddings with explicit dependency/freshness information. Revalidate authoritative selected revisions and deletion state. Do not cache transient transport errors as permanent missing knowledge.
- Bound each response's retrieval time, hydrated bytes and model input. Permit additional evidence rounds when the question warrants them. A budget stop should produce a scoped answer with a specific remaining gap, not an unsupported claim to have checked everything.

Avoid fixed memory-age cutoffs. An old source may be decisive; a recent repeated summary may add nothing. Distinguish when something happened, when it was reported, when it was revised and when its interpretation applies.

## How to tell whether it helps

Start with held-out synthetic histories whose required evidence identities are known to the evaluator and hidden from Ada's request. Include a single old fact, several-session synthesis, renamed entities, a later correction limited to one context, an older exception buried among duplicates, a contradictory source, a deleted source, a misleading topic brief, a temporarily missing semantic index and a question that has no answer in memory.

Compare the current pipeline, adaptive expansion without generated briefs, and adaptive expansion with briefs. Include an evidence-only oracle to separate retrieval failure from a model's inability to reason even when supplied the right evidence. Use multiple seeds and the same route/configuration. Do not treat one successful authored example as a measured improvement.

LongMemEval provides ready-made update, temporal, multi-session and abstention categories. LoCoMo contributes long conversational QA, event summarization and multimodal tasks, but its human-human dialogues differ from a tool-using personal assistant. Use public benchmarks alongside Ada-specific deletion, scope and control fixtures. [LongMemEval](https://github.com/xiaowu0162/LongMemEval), [LoCoMo paper](https://arxiv.org/abs/2402.17753).

Measure required-evidence recall at a fixed token budget, rare-exception recall, correction accuracy, unsupported claims, appropriate abstention and final answer completeness separately. Also record actual input/output tokens, cache billing, embedding calls, retrieval rounds, hydrated bytes, index/summary maintenance work and p50/p95 latency. Include failures and recovery in total cost. Selection counts and graph size are activity measures, not quality scores.

A useful result improves completeness and correction handling at comparable total cost, while keeping simple exchanges cheap. Proposed token or round limits should be tuning parameters until that comparison shows where the tradeoff lies.

## Limits

These sources establish useful mechanisms and evaluation methods. They do not select Ada's best embedding model, prove that a hierarchy is necessary, guarantee exhaustive recall or supply a measured budget for this installation. No proposed mechanism in this note has been evaluated against the owner's private history. The papers' model families and domains differ from the current runtime, so their headline gains should not become Ada performance promises.
