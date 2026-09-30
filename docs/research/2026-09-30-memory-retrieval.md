# Retrieval checks, September 2026

These checks accompany issue #38. They used an uncommitted 0.6.0 worktree based on `1e0214386d0a42d4a8eb8900030c12a01f389248`. Each live trial retained build metadata and a source-tree hash. The isolated fixtures did not change the owner's selected route, embedding settings or retained memory.

## Original evidence

Regression fixtures check rare independent evidence behind 60 copied summaries, challenges outside the related-record limit, exact UTF-16 quotation offsets, nearby qualifications, semantic matches without shared words, follow-up search passages and long paragraphs without breaks. Candidate ability fixtures page supporting and challenging evidence, distinguish recorded failure from attribution, navigate shared members and withhold derivatives after evidence deletion. Schema checks reject invented reviews and stale offer identities before dispatch.

Original sources remain canonical. The model receives exact excerpts for long sources and can inspect additional ranges. Assembly preserves all required quotation ranges, so a large necessary quotation can still produce a large context. A bounded candidate pool and partial source passages remain explicit limits.

## Actual embedding requests

The live fixture indexed 100 retained sources as 116 segments using `openai/text-embedding-3-small`, 1,536 dimensions and a new isolated generation. It called the normal indexing planner, embedding service, completion validation and semantic query service. It made 25 indexing requests in 23.86 seconds. Three authored paraphrase probes covered a rare qualified shipping rule, a proof preference and unsupported transfer. All three found the expected source and preserved its exact passage. Query times were 624, 623 and 643 ms. Model context sizes were approximately 49, 51 and 43 KB.

The provider reported 14,142 indexing input tokens and $0.00028284 for indexing. This excludes the three query embeddings. These three probes establish the tested paraphrases, not general semantic recall or reasoning accuracy. Coverage reported 100 fully embedded records while also reporting candidate-pool limits.

Run after building:

```powershell
node dist/tests/evaluate-memory-embedding.cjs --live
```

The local result is `tmp/evaluations/memory-embedding-af643e6d-b93f-4c7c-9b4a-f29042639b51/results.json`. It includes the generation, tree hash, provider usage and per-probe coverage.

## Fresh model selections

Each trial generated new opaque answer labels and long original documents with a rule, exception and another context's rule. The comparison asked the acting model to select evidence itself or used a separate selection turn as an assembler before answering. Both read the same retained evidence and exact excerpts. Recorded failed requests count in calls and latency.

| Trial | Acting behavior | Assembler behavior | Calls | Sample latency |
| --- | --- | --- | --- | --- |
| GPT 6.1 Sol, evidence expansion | 3/3 | 3/3 | 12 total | 37.94 to 49.40 s |
| GPT 6 Luna, optional generic selection | 0/3 | 0/3 | 6 total | 49.18 to 148.44 s |
| GPT 6 Luna, required offer-specific selection | 3/3 | 2/3 | 14 total | 48.32 to 108.58 s |

The initial Luna run returned missing proposals, invented review sequences and one invalid native response. The final run required a selection proposal, constrained review sequences to the actual offer and delivered precise correction errors. Its remaining failed assembler sample committed a valid selection but returned an empty final answer. All results, including failures, remain in the evaluation output. The experiments did not compare identical expansion policies across models, so they cannot attribute model differences to an expansion mode. They provide no evidence that a separate assembler improves this workflow.

Subscription calls reported token usage with unknown accounting and no dollar cost. Their input usage may include native session accounting; it should not be treated as the literal byte size of one Ada prompt. No paid-price estimate replaces that missing cost.

```powershell
node dist/tests/evaluate-context-selection.cjs --live --model codex/gpt-6.1-sol --expansion evidence --history 100 --variant fresh-sol
node dist/tests/evaluate-context-selection.cjs --live --model codex/gpt-6-luna --expansion relationships --history 100 --variant fresh-luna
```

Local comparison results are under `tmp/context-comparisons/601be962-f6a5-4ae1-b47f-cec1264eede4`, `87757170-a488-44c0-9187-efbf66b8c13b` and `d63d6e0f-a9ab-42ca-90be-1452c81b4c22`. The script limits evaluation correction attempts to three per sample; this is not a task time limit.

## Graph size and response bounds

One local synthetic benchmark added 100 connected group members to each source population. The connected-search response returned 20 summaries and 3,831 bytes at every size.

| Sources | Graph nodes | Graph links | Projection update | Retrieval query | Connected page |
| --- | --- | --- | --- | --- | --- |
| 100 | 101 | 101 | 32.2 ms | 50.2 ms | 6.8 ms |
| 1,000 | 1,001 | 101 | 323.9 ms | 76.1 ms | 8.5 ms |
| 10,000 | 10,001 | 101 | 3,861 ms | 597.7 ms | 51.7 ms |

These timings separate projection updates, retrieval and graph inspection. They describe this machine and fixture, not a latency guarantee. The fixed link count is the fixture's structure and does not establish control of learned graph growth. Run `node dist/tests/benchmark-retrieval.cjs`; the recorded result is `tmp/evaluations/retrieval-1016d74e-5cb4-43b8-bc26-ff671250a654.json`.

## Remaining measurement limits

The fixtures cover specific contradictory evidence and unsupported transfer. They do not establish broad competence, freedom from missed exceptions over arbitrary histories, or delayed-feedback improvement across fresh live tasks. A subsequent [paired review comparison](2026-09-30-memory-review.md) passed all authored scope probes in both modes and measured substantial review overhead, with no demonstrated accuracy gain. Live relevance and synthesis errors remain possible even when retrieval finds the right source. The application retains checks, recorded retries and inspectable evidence instead of treating successful fixture counts as guarantees.
