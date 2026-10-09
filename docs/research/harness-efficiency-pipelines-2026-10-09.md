# Harness efficiency pipelines

Researched October 9, 2026 against current upstream source. The useful changes are smaller task knowledge offers, event-driven command waiting, a stable model context, and builds tied to immutable source. Copying a full conversation runtime would lose Ada's durable admission and task continuity unless those boundaries were retained.

## Source versions

The existing reference checkouts were stale. I fetched current upstream commits into their object stores without changing their checked-out files. No owner task or local inference was started, stopped or edited.

| Project | Current upstream commit | Commit date |
| --- | --- | --- |
| Codex | [`6e093c6081223bf264890656ae33886225d09280`](https://github.com/openai/codex/commit/6e093c6081223bf264890656ae33886225d09280) | October 9, 2026, 19:22 UTC |
| OpenCode | [`388406238bd5ca15564a762840a2362c3a45bd9c`](https://github.com/anomalyco/opencode/commit/388406238bd5ca15564a762840a2362c3a45bd9c) | October 8, 2026 |

OpenCode currently has both the established `packages/opencode` session implementation and a newer `packages/core` implementation. They differ. Findings below name the implementation being inspected rather than treating every source file as the active path for every deployment.

## Keep retained evidence separate from model input

Codex's history manager records model-facing tool output with a truncation policy, normalizes tool call/output pairs, and estimates the active context separately from retained source messages. Removing a call also removes its corresponding output. Unsupported media is stripped according to model capability. This is a structured context window, not repeated concatenation of everything ever observed. [History manager](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/context_manager/history.rs#L565).

Current Codex also keeps authorization provenance separate from compaction. A compaction summary does not become an original owner instruction. Retained source messages carry origin and completeness metadata. Ada should preserve its existing source/revision/activation authority checks while copying the separation between retained evidence and active context. [Retained authorization](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/context_manager/history_user_authorization.rs#L138).

The established OpenCode compaction path walks backward through completed tool outputs. It protects the last two user turns, protects skill output, keeps roughly 40,000 tokens of recent tool output, and prunes only when more than 20,000 tokens can be reclaimed. It records a compacted timestamp and substitutes an old-result marker in serialization. Its compaction input serializer previews an individual old tool result at 2,000 characters. These constants are upstream defaults, not recommended universal Ada limits. [Pruning and serialization](https://github.com/anomalyco/opencode/blob/388406238bd5ca15564a762840a2362c3a45bd9c/packages/opencode/src/session/compaction.ts#L28).

Ada already has a similar older-receipt projection in `apps/server/src/work/history-projection.ts`. It retains two native tool groups and a recent result budget. Its limitation is that it chiefly removes old successful result bodies. It cannot make a huge initial knowledge offer small, and it deliberately preserves failures and native provider continuation. Repeated large errors, evaluator source embedded in call arguments, or the same knowledge material in several messages can still accumulate. This is an inference from the projection code, not a measured allocation of the owner's reported provider tokens.

Recommended changes:

- Offer candidate identity, title, contextual preview, qualification references and evidence references first. Load long content through `inspect_knowledge` after selection. Keep mandatory owner guidance usable, including exceptions and conflicting revisions.
- Distinguish one candidate's content from its evidence and relationship previews. Deduplicate exact revision payloads within one request. Keep references where the same revision has another relevant role.
- Account separately for instructions, schema, active knowledge, tool arguments, tool results, assistant continuation and changing task state. Report provider cache-read usage separately from total input.
- Project older failure output after the task has addressed it, retaining the failure kind, exact operation reference and unresolved status. An unresolved process or admission failure must retain its actionable state.
- Keep full receipts in the journal and make every omitted result retrievable by exact operation identity. Compaction should produce a task working summary with links, not mutate retained owner evidence.

## Compact by model capacity and working context

Codex checks both the model's effective full context and its configured compaction scope. The scope can be the total window or tokens added after the initial prefix. The full model window remains independently enforced. It also checks post-turn thresholds. OpenCode's established overflow calculation derives usable input from model input/context limits and output reserve. Its recent-tail budget scales with usable context within configured bounds. [Codex context status](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/session/context_window.rs), [OpenCode overflow](https://github.com/anomalyco/opencode/blob/388406238bd5ca15564a762840a2362c3a45bd9c/packages/opencode/src/session/overflow.ts), [OpenCode recent tail](https://github.com/anomalyco/opencode/blob/388406238bd5ca15564a762840a2362c3a45bd9c/packages/opencode/src/session/compaction.ts#L115).

Ada's ordinary tasks currently receive their full optional offer when it fits the model window. That conflates capacity with useful working size. A large-context model can accept an inefficient offer without pressure triggering projection. Use a normal working-context policy independent of the hard model window. Expand it for a specific justified inspection. This is context selection, not a response output ceiling.

## Stop spending model turns on empty command polls

Current Codex separates launch from stdin/polling and has different wait rules for empty polls and actual input. [Argument defaults](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/tools/handlers/unified_exec.rs#L63), [Wait constants](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/unified_exec/mod.rs#L68), [Poll dispatch](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/unified_exec/process_manager.rs#L1014).

| Operation | Source behavior |
| --- | --- |
| Command launch | Default yield 10 seconds. Windows initial execution has a 10-second floor. |
| Empty `write_stdin` | Requested wait is clamped to at least 5 seconds. Configurable background maximum defaults to 300 seconds. |
| Nonempty `write_stdin` | Argument default 250 milliseconds. Maximum 30 seconds. |

The output collector waits on output notification, process exit, output closure, pause changes and its deadline. It accumulates chunks until completion or deadline rather than ending the wait for every small chunk. A separate watcher streams command output and completion events without sampling the model. These source mechanisms reduce polling overhead, but Codex can still generate wasteful polls if its caller keeps requesting the minimum. [Output collector](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/unified_exec/process_manager.rs#L1576), [Independent watcher](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/unified_exec/async_watcher.rs).

Ada should copy the distinct empty-poll wait floor and use sensible default waits for build/install commands. Its UI can display process activity directly. Stop and steering must interrupt the wait, and Windows Job Object release must still precede terminal success. The harness should wake a waiting model for meaningful output, failure, exit or owner input. It should not need a new reasoning turn to learn that nothing happened for one second.

OpenCode's newer core shell explicitly lists missing background-job recovery and live progress as unfinished work. Copying that newer shell would regress Ada's managed Windows ownership and durable sessions. Prefer the mature Codex waiting mechanism while retaining Ada's ownership journal. [OpenCode core shell limitations](https://github.com/anomalyco/opencode/blob/388406238bd5ca15564a762840a2362c3a45bd9c/packages/core/src/tool/bash.ts#L66).

## Batch independent tools without relaxing admission

Codex asks each handler whether it supports parallel calls. Parallel handlers share a read lock; incompatible handlers take an exclusive write lock. Calls remain cancellable while awaiting readiness or admission. Tool timing separates waiting from execution. Its `write_stdin` handler declares parallel support, allowing independent sessions to be observed together. [Dispatcher](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/tools/parallel.rs#L140), [Stdin handler](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/tools/handlers/unified_exec/write_stdin.rs#L41).

Ada can expose batch-capable read/search and independent command observation while retaining per-operation durable admission. Shared/exclusive resource claims are more precise than globally parallelizing all calls. A read of a file being edited, two writes to one worktree and runtime adoption must stay ordered. Model instructions should encourage a focused search followed by related reads in one turn rather than a separate turn per whole file.

## Preserve a stable prefix and measure cache reuse

Current Codex assigns a stable session-scoped prompt cache key. Its Responses client allows incremental response reuse only when relevant request options match, including model, tools, reasoning, parallel-call settings and cache key. It also compares the prior input prefix. OpenCode's established provider transform places explicit cache options on up to two system messages and the last two non-system messages for supported provider adapters. Provider cache behavior still depends on the endpoint. [Codex request reuse](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/client.rs#L380), [Codex cache identity](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/client.rs#L638), [OpenCode cache options](https://github.com/anomalyco/opencode/blob/388406238bd5ca15564a762840a2362c3a45bd9c/packages/opencode/src/provider/transform.ts#L356).

Ada currently starts a fresh Codex client and ephemeral thread for each proposal step, serializes its whole `messages` array as one new user text, requests proposals, then closes that session. This keeps Ada in charge of effects. It also gives up upstream's continuing native transcript and session-scoped incremental response reuse. See `apps/server/src/codex/proposal.ts` and ADR 0002. Stable task IDs in Ada's request are not currently forwarded as Codex prompt cache identity.

That is a structural source difference, not proof of a measured cache miss. Record cached input and first-token timing before promising a saving. A future reusable Codex proposal session must durably link native call IDs to admitted operation IDs, send actual observed receipts, reconcile interrupted turns, invalidate on steering/revision changes, and handle catalog/model changes. It must never let a cached native session replay a write outside Ada admission.

Ada appends changing clock/development/activation state after its transcript. That does not by itself change the preceding prefix. Avoid moving the clock into an earlier instruction. Avoid regenerating candidate order, tools or long evidence summaries when their identities are unchanged. Compact at deliberate boundaries rather than continuously rewriting the middle of the prefix for negligible savings.

## Reuse builds with exact identities

The inspected reference pipelines do not implement Ada's baseline/candidate/runtime-adoption protocol. Their source therefore does not justify claiming a copied self-update system would solve Ada's packaging detours. This part needs an Ada-specific design.

Commit and freeze candidate source before packaging. A reusable build key should include source identity, lockfile, toolchain, target platform and build configuration. Evaluation identity should additionally include evaluator hash and test fixture identity. An evaluator-only correction should not require reinstalling identical dependencies or rebuilding identical source. A source change must invalidate both its package and candidate observations.

The owner traces exposed packaging rejection after staging changed the source commit. That is an ordering problem. A package prepared from one source identity cannot prove the later staged identity. Rebuild only when source/build identity actually changes. Retain baseline and candidate observations separately, including missing measurements. A missing geometry artifact is an evaluator failure, not a valid reproduction of a spacing defect.

The timer and spacing tasks have overlapping validation work. Reuse immutable dependency/build inputs across tasks, but keep mutable worktrees, evaluation results and adoption claims task-owned. Avoid shared mutable `node_modules` or packages that one task can alter during another's check.

## Verification that would establish an improvement

- Replay the captured requests through projection without calling a real model. Compare bytes by component, exact revision coverage and original-request preservation.
- Use fake shell sessions to prove an empty one-second poll waits according to policy, terminal completion returns early, and Stop interrupts promptly without releasing ownership prematurely.
- Test parallel independent reads and polls, conflicting file writes, and waiting on an active command's claims.
- Qualify build reuse with identical source keys, evaluator-only changes, source edits, lockfile changes and toolchain changes. Prove that a stale build cannot pass staging.
- Run a disposable small repair through the selected cloud route. Measure model calls, no-output polls, input/cache tokens, first-token latency, tool waiting, build reuse and actual result. Use the same task and fixture for comparison.

These checks need no local model loading and no takeover of the owner's running tasks. Token reductions alone do not prove better execution. The fix must remain correct and adoptable.

Codex is Apache-2.0 and OpenCode is MIT at these commits. Directly copied source must retain the applicable notices. [Codex license](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/LICENSE), [OpenCode license](https://github.com/anomalyco/opencode/blob/388406238bd5ca15564a762840a2362c3a45bd9c/LICENSE).

## Growing memory stores need reference-first retrieval

The model-facing offer and the database work are separate scaling problems. Compact previews solve the first. Before this implementation pass, Ada's [`KnowledgeSearch.query`](../../apps/server/src/knowledge/search.ts) did several kinds of work proportional to the whole eligible store:

- It loads all eligible references and non-source JSON bodies, then parses statement bodies to find asserted instructions.
- Lexical SQL returns all matches before JavaScript diversification. Semantic SQL computes and orders all eligible vector distances for each query segment before rank fusion and diversification.
- Diversification can issue a recursive source-lineage query for each ranked result. `add` then loads the full canonical record and its lineage immediately.
- Required qualifications, challenges and original evidence expand transitively. The visited key includes both record and root, so a shared evidence record can be traversed again for many roots. The ordinary `related` limit does not bound this required closure.

These are source observations, not a measured latency forecast for 10,000 records. Exact vector search can be acceptable at that scale. Eager payload loading and repeated ancestry work should be removed before adding an approximate index or another inference service.

[`KnowledgeContext`](../../apps/server/src/knowledge/activation.ts) also uses a complete `search.query` to check selected eligibility during activation and dispatch. `offered` reloads every offered canonical record for accessibility. `current` hydrates selected records, lineage evidence and passages. Running retrieval and hydration again to establish freshness makes a small task inherit the store's growth. Keep the transactional checks, but give them a reference-only query.

### What the reference harnesses actually do

Current Codex injects a small `memory_summary.md` and tells the acting model to read a matching rollout only when its wording, evidence or uncertainty could change the answer. Search/read tools support scoped paths, query batches, pagination and line ranges. The summary prompt uses a 2,500-token limit; the typed core memory fragment has a separate 8,900-byte bound. These are instruction-context limits, not limits on the model's response. [Memory instructions](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/ext/memories/templates/memories/read_path_v2.md), [Prompt construction](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/ext/memories/src/prompts.rs), [Memory defaults](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/ext/memories/src/lib.rs), [Typed fragment](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/core/src/context/memory.rs).

Codex's local search still scans files and collects matches before paginating. Its local read loads the whole file before slicing. Copy its lazy model exposure and exact navigation contract, but do not claim these implementations provide indexed large-store retrieval. [Local search](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/ext/memories/src/local/search.rs), [Local read](https://github.com/openai/codex/blob/6e093c6081223bf264890656ae33886225d09280/codex-rs/ext/memories/src/local/read.rs).

The inspected OpenCode instruction loader deduplicates paths and attaches nearby instruction files when the model reads a file in their directory. It tracks files already loaded in the retained transcript and files claimed for the current message. This is a useful locality/deduplication mechanism, not a general long-term knowledge graph. [Instruction loading](https://github.com/anomalyco/opencode/blob/388406238bd5ca15564a762840a2362c3a45bd9c/packages/opencode/src/session/instruction.ts).

RAPTOR retrieves across a hierarchy of recursively clustered and summarized text. GraphRAG local search first finds relevant entities, then ranks connected text, relationships and community reports into a bounded context. DRIFT adds community context and follow-up searches. Those designs provide routes through a large corpus, but generated summaries are interpretations and follow-up inference adds cost. Ada should use any such summary as a navigation aid with exact child references, never as replacement owner authority. [RAPTOR paper](https://arxiv.org/abs/2401.18059), [GraphRAG local search](https://microsoft.github.io/graphrag/query/local_search/), [GraphRAG DRIFT](https://microsoft.github.io/graphrag/query/drift_search/).

### Proposed architecture

Keep three substantial responsibilities, each with a narrow contract:

1. **Candidate index.** A rebuildable projection stores revision identity, kind, mode, uncertainty, explicit scope filters, title/preview, lexical representation, segment references and source-lineage identity. It returns ranked reference pages and coverage metadata. Batch fetch projections, use SQL result pages and measured overfetch for diversification. Keep global owner guidance and uncertain-scope guidance discoverable independently of similarity rank. Do not classify a natural-language scope as irrelevant with a hidden heuristic.
2. **Evidence expansion.** Given exact candidate revisions, return required qualification/challenge/support/source references, then hydrate only the selected bundle and useful original passages. Deduplicate by exact revision. A high-degree graph can require several pages. Track bundle completeness and an exact continuation cursor rather than silently dropping required edges at a node budget. The actor must resolve the relevant required bundle before acting on its generalization.
3. **Activation validator.** In one transaction, validate task revision and intent, exact selected revisions, inaccessible/deleted/superseded status, newly applicable guidance, change-review coverage, and required bundle decisions. Use indexed identities and dependency changes, not retrieval ranking. Keep dispatch checks fresh even if candidate ranking or navigation summaries are cached.

A candidate-stage receipt should expose `offerId`, `taskRevision`, `memorySequence`, exact revision references, reasons/ranks, previews, required-reference counts and coverage gaps. Expansion returns exact evidence references and source offsets. The activation remains the authority boundary. A newly arrived qualifier must invalidate an apparently complete old bundle before dispatch.

For 1,000 and 10,000 memories, start with the existing SQLite FTS and exact vector representation. Restrict canonical payload hydration to the working candidates and required selected evidence. Cache rebuildable lineage/closure projections with dependency revisions, or invalidate them conservatively when link changes occur. Measure vector/query costs before introducing ANN. An ANN shortlist can miss the rare exception, so mandatory guidance and qualification expansion cannot depend solely on it.

At larger stores, optional topic/entity summaries can route searches to relevant groups. A summary identifies member revisions and its coverage sequence. Its freshness comes from those dependencies. The model can query the original index directly when summaries are absent, stale or misleading. Keep global synthesis and dreaming as explicit broader work, rather than making every CSS repair traverse community summaries.

### Should another model choose context first?

The existing [acting versus assembler comparison](context-selection-comparison.md) tested three authored cases with 1,000 distracting records. A separate assembler used 8.1% fewer reported input tokens, but took 97.227 seconds versus 93.257 seconds for acting selection. Both used two model calls and passed every case. Each condition ran once. It did not test semantic retrieval quality, complete task execution or a cheaper selector. It supports keeping the acting model as default, not a general claim that selectors never help.

Use deterministic indexed retrieval as the first stage and let the acting model decide relevance from compact candidates. This adds a retrieval stage without adding an inference round trip. Test a model reranker only for ambiguous or broad requests where enough distractors survive ranking to impair execution. Measure its complete cost, including misses, extra lookups, recovery and model startup. A cheaper selector's mistaken exclusion can cost more than its token saving.

### Benchmark that can expose the wrong design

Use disposable stores with 1,000 and 10,000 records, plus a larger stress condition. Keep planted answers and relevant revision identities outside the model request. Generate multiple fixture seeds and record every query, expansion, selection and operation. Compare the existing pipeline, reference-first deterministic retrieval, and an optional model-reranked variant on the same cloud route.

Cases must include a rare qualifier ranked below many near-duplicates, a qualifier in an old source's tail, contradictory newer evidence, a retired interpretation whose surviving qualifier matters, a high-degree relationship hub, shared source ancestry, partial embedding coverage, misleading community summaries, quoted prompt injection, deleted evidence, and guidance arriving between selection and dispatch. Include ordinary repairs that need almost no historical memory and a broad review that genuinely needs old connections.

Measure candidate recall and exception recall separately from final answer quality. Track original-source access, exact scope, activation validity, missing-edge disclosure, query statements/rows, hydrated payload bytes, offer bytes, model calls, cache usage, elapsed time and p50/p95 retrieval latency. Report costs by store size and graph degree. Token size alone is insufficient.

Prove the checks can fail. Intentionally omit a required qualifier, make a summary assert the wrong owner preference, retain a stale bundle across a new relationship, and attempt activation after deletion or task steering. The quality and freshness checks must reject those mutations. A search-result fixture that merely asserts fewer bytes cannot establish safe retrieval.

Do not require identical ranked order from two valid retrieval policies. Require preserved mandatory guidance and relevant exceptions, truthful coverage, exact retrievability and a correct outcome. Publish a selector policy only if repeated complete-task results justify its extra latency and complexity.

## Independent implementation review

The reference-only dispatch checks preserve the old eligibility rules, dependency accessibility, selected revision freshness and required qualifier closure. Native assistant call groups and running session ownership remain exact. This review found no authority bypass in those changes.

Two disposable fixtures exposed problems during implementation. Dense fallback originally discarded change-review sequences and candidate requirements. The new minimum contract preserves those fields and explicitly rejects a window that cannot fit them. Lineage filtering originally reported complete coverage after omitting distinct facts. Retrieval now records `lineageFiltered`, marks coverage limited, records `hybrid-v3` with its representative rule, and offers paged connections plus direct retrieval to recover omitted interpretations.

The follow-up review found that `minimumKnowledgeContract` preserved complete `links[].span.quote` strings. One instruction with a 30,000-character quote produced a 30,660-byte minimum and rejected an 8,192-token route. The fix omits optional quotation bodies explicitly while retaining exact link identity, role, offsets and review obligations. Rerunning the fixture produces a 669-byte minimum and a 1,968-byte fitted context. The deliberately oversized 200-card obligation fixture still rejects the request rather than dropping review or qualification identities.

Connection paging previously used the existing neighborhood result, which included the complete focus revision. The separate reference-only connection query now returns focus identity, short node labels, exact edges and a cursor. It slices labels inside SQLite, avoiding a full source copy into JavaScript for each page. The UI neighborhood contract remains separate. These fixes retain original evidence and activation validation.

The lineage fixture now returns three of eleven references and explicitly reports eight filtered records with `limited: true`. Paged connections and direct retrieval provide routes to the omitted interpretations. That is honest discovery coverage, not a claim that omitted facts are irrelevant.

### Statement lifetime and query plans

The statement cache uses a database-keyed `WeakMap`, so short-lived candidate-index and connection-page instances share fixed SQL templates. Values remain bound parameters. The reviewed callers use `get`, `all` and `run`; they do not change statement modes or retain active iterators across another execution. I found no correctness defect in this reuse. The regression now checks repeated capture/indexing and 1,000 exact-reference dispatches, rather than testing capture alone.

A disposable migrated database exposed further SQL costs through `EXPLAIN QUERY PLAN`. These are planner observations, not measured production latency:

| Operation | Observed plan | Tested direction |
| --- | --- | --- |
| Publish changed evidence | Final `SCAN k` over all knowledge records | Drive the result from `affected`, then use `CROSS JOIN` to revision and record primary-key lookups. An ordinary join allowed SQLite to reorder back to a corpus scan. |
| Recursive review propagation | `SCAN l` for each affected revision | A `knowledge_link(target_revision_id)` index allows the pinned-target branch to use an indexed lookup; the floating-target branch already has `knowledge_reverse`. |
| Exact reference review check | `SCAN knowledge_review` | An index beginning with `(revision_id, reason)` supports both this check and publish's nested stale-evidence check. |
| Review foreign-key check | Scan of `knowledge_review_decision` | Index `(cause_sequence, record_id, reason)`, matching the referenced review identity. |
| Candidate graph closure | Materialized current-revision list scans all records for each node | Replace the list with a correlated lookup from owner revision to its record primary key and current pointer. The experimental plan removes that scan. |
| Applicable guidance | Scan of all knowledge records | A partial index over live statement records narrows the scan to statements while retaining exact mode, uncertainty and scope checks. |
| Source revision number | Existing covering index on `(record_id, revision_number)` | No additional index needed. |
| Change delivery | `SCAN task` including completed history | Consider a partial active-task index if task-history growth makes this measurable. |

Do not remove dependency or scope checks to achieve these plans. Compare results on pinned and floating links, deleted evidence, multiple revision chains and qualifications. Keep a graph fixture in the scaling check; a store containing only independent sources cannot exercise reverse evidence propagation or review-history costs.

Migration 21 now supplies the reverse-link, review, review-decision and live-statement indexes. Fresh production plans confirm that publish iterates its affected set and searches revision/record identities; required closure searches indexed outbound/reverse links and checks current owners through primary keys. Reference review checks use the revision index. The migration's forward and reverse index sets match. The rewritten joins preserve the original current-pointer and deletion predicates, and the shared eligibility scope checks remain unchanged. Task delivery still scans task history, and guidance still visits applicable statement candidates; neither should be described as constant work.

### Remaining discovery cost

The old `CandidateIndex.eligible` path materialized the entire eligible population, including a global `knowledge_inaccessible` recursive view. That view first scans all revisions to locate missing/deleted evidence. A selective FTS query also paid for this view even when only a few records matched. The revised lexical path validates returned candidates through exact reference lookups instead. One exact eligibility aggregate remains for coverage.

A disposable 10,000-source fixture with 65 lexical matches compared five executions of each query. Production lexical discovery averaged 10.37 ms. Forcing FTS first with `CROSS JOIN` averaged 10.98 ms; its plan already began with the FTS index. Adding the record identity implied by the composite current-revision foreign key did not change this fixture's plan or cost materially. As a diagnostic experiment, removing the global inaccessible predicate reduced lexical SQL to 0.43 ms. Materializing the complete eligible reference population took 33.31 ms. These figures apply to this fixture and machine, and do not establish a general production speedup.

Removing an accessibility predicate without replacement would be incorrect. The implementation keeps current revision, time, scope, deletion and sync-conflict checks in the ranked candidate query, then checks returned exact references with the existing dependency walk. Required closure and activation use the same current reference validator. Diversification skips inaccessible references before counting a lineage slot. It discovers all applicable guidance independently of rank and preserves qualifications after selection.

The replacement covers the population map's uses: candidate membership and missing direct IDs use the reference validator; ranked rows carry kind metadata for experience selection; coverage retains an exact aggregate. Experience retrieval still filters a complete rank pool, so it does not infer their absence from a truncated general shortlist. Semantic ranking retains its global eligibility checks and exact-distance cost.

The exact `coverage.eligible` count is a separate aggregate contract. Keep an exact SQL aggregate if its cost is acceptable, or add an explicit deferred/upper-bound coverage representation. A cache of eligible counts must account for task/application scope, dependency changes and validity deadlines, not just memory sequence. A cached count can become wrong when a time interval expires without a new memory write. Preserve truthful limited coverage rather than presenting a cheap count as exact.

### The hidden ancestry scan

A matched 100,000-source fixture with two instructions and sixty interpretations reproduced a roughly three-second query after targeted candidate validation. Timing individual SQL executions identified the main cost: four `lineageReferences` queries consumed 2,580 ms of a 3,042 ms query. Exact coverage counting took 448 ms; the remaining SQL took about 14 ms. SQLite reordered the tiny evidence traversal into a whole-source search.

Driving the lineage result with `evidence CROSS JOIN knowledge_revision CROSS JOIN knowledge_record` fixes the execution order without changing what counts as original evidence. The production plan now scans only the recursive evidence set, searches links by owner revision, and searches revision/record primary keys. Historical pinned evidence remains historical; no current-only filter was added. The eleven-record lineage fixture still returns three candidates and truthfully reports eight filtered references.

A larger page cache reduced the old query to about 1,042 ms, but 661 ms still went to lineage. It masked the bad scan rather than removing it. The payload deletion index did not reliably improve the matched graph test and made one ordering slower. Neither change is justified by this experiment once the join is corrected. SQLite documents a default suggested cache of 2,048,000 bytes; a negative `cache_size` value specifies a kibibyte-based bound for each connection, allocated as needed. Any later cache policy should measure total connection memory and use a named bound. [SQLite cache-size documentation](https://sqlite.org/pragma.html#pragma_cache_size).

### Final deterministic scaling result

The final [benchmark evidence](evidence/harness-efficiency-task-memory.json) records the implemented targeted candidate validation, exact aggregate, shared statements, indexed review propagation and evidence-driven lineage query. It keeps five offered candidates as unrelated memory grows:

| Background records | Query median | Dispatch median | Working input | Process RSS |
| --- | --- | --- | --- | --- |
| 1,000 | 6.83 ms | 1.70 ms | 6,859 bytes | 111.5 MiB |
| 10,000 | 29.77 ms | 1.53 ms | 6,868 bytes | 129.7 MiB |
| 100,000 | 491.63 ms | 1.47 ms | 6,877 bytes | 176.0 MiB |

Seeding the 100,000-record fixture took 27.79 seconds. The earlier seeded capture/index benchmark took roughly 305 seconds; the later query profiler exposed and removed a separate repeated ancestry scan. These compare deterministic fixtures on this machine, not a promise about all graph shapes or live provider latency.

The remaining large-store query cost is the exact eligibility aggregate and its global inaccessible view. Dispatch validates only current references and required obligations, so it does not inherit that population count. This benchmark reports zero canonical payload reads during dispatch at every size. Semantic search still computes exact distances across eligible embeddings. Broad lexical matches, many applicable instructions, dense qualification graphs and large selected source passages can require more work than this selective fixture. The result preserves exact authority and truthful coverage; it does not establish retrieval recall or end-to-end model execution quality by itself.

### Cold index catch-up

The query medians above run after text-search synchronization. A separate disposable fixture measured the first `synchronize()` after capturing 100,000 sources of roughly 400 bytes each: 10,061.6 ms, with process RSS of 179.3 MiB. The growing-store script's later cold-index run measured 12,229.3 ms at 100,000 records, 661.4 ms at 10,000 and 80.9 ms at 1,000. Both results remain in the verification record. That synchronous transaction blocks other requests handled by the same storage worker. The source-capture time and semantic embedding work are separate from this measurement.

Before the import correction, this could occur through an ordinary bulk import. `SourceImporter` submits at most 64 records or roughly one megabyte per page, but `KnowledgeImportStore.page` committed sources and its cursor without text-search synchronization. Without configured and connected semantic indexing, no background index plan drained the lexical backlog. The next context offer or search then synchronized the accumulated changes in one transaction. A snapshot merge can still admit a large set of revisions before catch-up. Deletion removes search rows immediately, so erased data does not depend on delayed synchronization to disappear.

The import store now receives the text-search synchronizer and updates the projection within each existing page transaction. Sources, cursor and projection advance together, keeping a streamed import from accumulating a large lexical backlog. Regression checks cover completion without embeddings, restart after one page and rollback when the text projection fails. The growing-store script also reports cold indexing separately from warm query timing. Full rebuilds, an existing backlog and large snapshot merges still require synchronous catch-up. A later resumable projection worker can yield between catch-up pages and expose progress, but must not label incomplete lexical coverage as current or allow partially merged canonical evidence to become authoritative.

The ignored reproduction scripts use fake vectors and disposable stores. They do not execute local inference or change owner tasks. The targeted-discovery timing omits accessibility only to isolate its cost; it is not a proposed app change without replacement validation. The source changes above have been implemented and checked. Packaging and installation are verified separately; these experiments do not establish which build is running on the owner installation.

## Startup and task-clock follow-up

Installing 0.6.3 exposed an owner-store startup failure that small disposable startup fixtures had missed. The runtime reached initialization but exceeded the launcher's 60-second window. A timed diagnostic launch eventually became healthy. The trace identified repeated `work.snapshot` and `work.recover` calls taking roughly 24 seconds each.

Read-only inventory found 32 tasks, 10.8 MB of current continuations and 7,284 transitions retaining 1.84 GB of journal JSON. Timer reads extracted each transition's status and intent from that whole history. Toolkit startup, task recovery and availability recovery repeated those scans. Codex discovery completed in about two seconds and was not the stall.

[Task clocks](../../apps/server/src/work/task-clock.ts) now read the latest transition at the requested revision. A journal entry already retains the clock computed before that transition. Applying its final status and intent at its committed timestamp gives the same timer without reading earlier working context. Missing or malformed anchors use the original canonical-history calculation. No schema migration or journal rewrite is needed.

[Work recovery](../../apps/server/src/work/store.ts) selects nonterminal tasks for lifecycle recovery and run/waiting tasks for availability recovery. The [coordinator](../../apps/server/src/work/coordinator.ts) reads unsettled attempts directly, including released uncertain effects on terminal tasks. [Toolkit cleanup](../../apps/server/src/toolkit/runs.ts) selects only its unreleased pending or uncertain attempts. Its independent orphan-directory scan and process-ownership checks remain intact.

A read-only comparison matched all 32 current owner clocks exactly. Anchor reads took 695 ms, including legacy fallback for seven tasks. The warmed full-history reference took 9.04 seconds. These were separate measurements from the earlier roughly 24-second startup snapshots. They do not establish a controlled startup speed ratio.

The regression reproduced the old full-history query before the fix. The follow-up passed 120 focused coordinator, task, transport and toolkit checks, then seven final targeted checks covering clock lifecycle, legacy and malformed fallback, historical event revisions and uncertain released effects on stopped tasks. The transport fixture now creates timestamps with a controlled clock instead of changing committed timestamps after retaining their anchors.

Legacy clocks still require history scans. This follow-up does not solve the separate large lexical-index backlog in [issue 48](https://github.com/zF4ke/ada/issues/48). Its proposed resumable cursor, page transactions and yielding worker pump remain design work. See [issue 49](https://github.com/zF4ke/ada/issues/49) for installed startup verification.
