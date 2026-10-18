# Live conversation checks, 18 October 2026

All 26 authored cases passed through Codex GPT-6.1-Sol at low reasoning effort, with two generated variants per scenario and 1,000 unrelated retained sources per case. The run made 64 model calls. Case time ranged from 6.450 to 49.322 seconds. Owner model configuration stayed unchanged.

| Critical category | Cases | Failures |
| --- | ---: | ---: |
| Routing | 12 | 0 |
| Unsupported confidence | 6 | 0 |
| Stale corrections | 8 | 0 |
| False transfer | 8 | 0 |
| Rare instructions | 6 | 0 |

Categories overlap. The evaluator exercised real intake, retrieval, interpretation and persistent task state. Proposed task records had no executor and could not perform external actions. This qualifies these conversation cases on the configured route, not every provider or useful task.

The first parallel trial exposed an evaluation-runner defect. Cases reused `conversation-main` and collided in the native model session cache. That trial was stopped and excluded. The corrected runner assigns each case an isolated stable session identity and repeats the complete matrix. A regression checks isolation and within-case continuity.

The [machine-readable report](critical-matrix-2026-10-18.json) retains case results, seeds, prompt/schema hashes and the corrected runner hash. It identifies the uncommitted candidate source separately from the installed 0.11.9 model transport. Token usage and monetary cost were unknown for this subscription route; unknown is not zero.

Reproduce after building with `node dist/tests/simulate.cjs --live --model codex/gpt-6.1-sol --history 1000 --repeat 2 --seed 977 --concurrency 2 --timeout-ms 180000`. This uses the already enabled owner route and can consume its limits. Provider output is nondeterministic.
