# Memory relationships audit

On October 9, the owner asked whether the empty relationship view meant the graph or background memory review was broken. This audit inspected the installed SQLite database in read-only mode and traced the saved native model requests, tool results, review queue, storage validation and graph presentation. It did not change owner memory, run a review, load a model or invoke inference.

## Observed state

The database contained 90 current sources, 15 statements, 10 experiences and 15 assets. It contained no relationship records, including historical revisions. Its links comprised 41 `derived_from`, 10 `outcome` and 10 `related` references. These references are evidence and task connections; they do not imply that an explicit semantic relationship record exists. The UI was reporting an actual absence, rather than hiding retained relationships.

Background review was enabled with a minimum interval of 120 seconds, an owner-idle delay of 30 seconds, a daily revisit interval, at most eight triggers per batch and 16 model calls per allowance. Five review jobs had completed and two had failed. Ten eligible records were pending, comprising three imports, six new sources and one outcome. At inspection, owner work was active, so the scheduler correctly delayed background review. The daily revisit deadline was overdue under that priority gate. Daily revisiting rotates through at most eight records; it does not review every memory every day.

The five completed jobs had retained no new knowledge revisions or owner-facing insights. One successful `revise_knowledge` operation acknowledged a processing review with `changes: []`; it did not create or revise a relationship. No relationship proposal had been rejected by persistence because none had been proposed.

## Evidence delivery and model judgment

All source seeds in the completed jobs appeared with their full original text somewhere in the saved request context. Counting explicit `inspect_knowledge` calls alone would therefore understate evidence delivery. Requiring extra reads would add overhead without proving better review.

All 130 current records had lexical and FTS entries. Stored embedding segments had 159 vectors out of 160 segments; one source segment had failed because an embedding response did not match its request. This isolated failure does not explain the inspected review outcomes. Their saved search receipts reported complete embedding coverage of the eligible records at that time, no missing direct IDs and no semantic errors. Retrieval and presentation explicitly reported ranking or preview limitations.

The completed Codex review beginning `7815bf82` retrieved both statement `91e8dfe1` and statement `902d0f7f`, along with original owner sources `613817f2` and `f300d6d0`. Those records describe one reported happy episode and the owner's tentative explanation. A proposed contextual relationship could preserve that explanation without asserting causation. The model instead retained the separate statements and declined a causal conclusion. That is conservative judgment, not missing evidence or a rejected write.

The daily revisit beginning `2f64b107` recognized several chronological connections in its completion summary. It connected timer idea `13b54a0f` to approval source `19f3b27f`, a task outcome `e9e0ffd0`, and later feedback `b0904ebf`. It distinguished recorded completion from owner approval and left those findings in task history. Such cases are useful candidates for evaluating whether review should retain a scoped relationship or report an insight. Their existence does not justify relationship quotas or automatic materialization of owner memory.

The GLM review beginning `a8d1a6c9` supplied a false explanation for its no-change outcome: it claimed that the batch had no knowledge write path. Its five requests after activation explicitly offered `revise_knowledge`, `consolidate_knowledge` and `report_memory_insight`. That is a model judgment error. Its separate claim that no interpretation of the writing-instruction thread existed was consistent with the timeline: the retained preference was created later that day.

## Production paths and regression coverage

`apps/server/src/knowledge/content.ts` validates relationship meaning, contextual scope and at least two distinct participants. `knowledge/store.ts` stores exact revision references and evidence spans, prevents duplicate meaning and circular derivation, and returns relationship nodes through both `graphSearch` and `neighborhood`. The desktop neighborhood view accepts relationship nodes and participant edges; it does not suppress them by kind.

Existing `tests/knowledge.test.ts` covers relationship persistence, shared evidence lineage, neighborhood direction, pagination and historical revisions. The added `tests/memory-relationship-pipeline.test.ts` closes the integration gap. It schedules a real automatic-review job through production persistence and coordinator code, supplies scripted native calls through a fake model, activates two synthetic owner sources, retains an evidenced contextual relationship through `revise_knowledge`, and completes with the accepted write operation as evidence. After reopening persistence, it checks graph search, outgoing and incoming participant edges, exact provenance revisions and quoted spans, unchanged originals, and the absence of owner task actions or another model route.

The isolated integration test passed. This proves that a valid scripted relationship can travel through the review and graph pipeline. It does not prove that a particular live model will identify useful relationships, that every no-change decision is justified, or that long-term review is useful. Those remain outcome-quality questions requiring controlled synthetic evaluations and owner feedback. No live qualification was performed in this audit.

## Later controlled qualification on October 9

The later [native memory review quality qualification](memory-review-quality-2026-10-09.md) used production review code and Codex 6.1 Sol medium with synthetic sources in disposable homes. All three cases completed. The model retained a useful shared-report connection, preserved explicit causal uncertainty and declined to treat copied notes as independent corroboration. Both relationship writes initially lacked original-source derivation; persistence rejected them and the model corrected them. Original source revisions remained unchanged.

The evaluation also diagnosed a native tool-exposure bug caused by Codex's model-selected Code Mode and Ada's disabled Code Mode host. The qualification document records the causal probe, production exposure fix, actual receipts and latency. These findings add evidence about the controlled native path. They do not change the historical owner counts above or establish that existing no-change reviews should be rewritten.

A final connection recheck used the production native `ada` namespace and clearer original-source evidence instructions. It completed in seven calls and 106.662 seconds with no rejected write, preserving both source revisions and exact evidence spans. The previous connection run needed eight calls and one corrected rejection. This single comparison does not establish a general performance or quality improvement.
