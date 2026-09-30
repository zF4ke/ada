# Critical memory evaluation

The `conversation-history-v3` evaluator runs the real intake, persistence, retrieval and interpretation path in isolated databases. It uses the owner's already enabled model routes through the installed server API. It does not change the selected route, enable another account, write the owner's conversation, or execute proposed tasks.

The suite has thirteen authored scenarios. Each repetition gets a fresh seed and source identities. The source inputs and answer keys are written before inference. Opaque location and label values vary with the seed. Background history contains 100 independent sources per case. Critical results are reported separately for routing, rare instructions, false transfer, stale corrections and unsupported confidence.

Answer cases require a valid JSON object with exactly the requested fields and values. A reply containing all the expected words with swapped contexts fails. Unsupported approval and tentative outcomes presented as certain fail. Invalid JSON fails as a response-format failure, even if its readable words suggest the right conclusion. The evaluator also checks source preservation, input receipt replay, duplicate task creation, task controls and unwanted global guidance.

## Initial live results

| Route | Seeds | Passed | Calls | Critical failures |
| --- | --- | ---: | ---: | --- |
| GPT-6 Sol | 19043, 123772 | 26/26 | 77 | None in these cases |
| GPT-6 Luna | 57391, 162120 | 24/26 | 98 | One old-import intake timeout and one scoped-feedback interpretation timeout |
| Ling 3.0 Flash VL through OpenRouter | 84291, 189020 | 2/26 | 102 | Mixed interpretation/retrieval proposals, routing errors, repeated searches and invalid requested JSON |

All three runs completed all 26 planned cases and retained the original owner model configuration. These runs used the released 0.6.0 interpretation behavior. The initial Luna and Ling failures remain in the report after repairs. A failed sample is never replaced by a passing rerun.

Sol's result supports these authored cases for that route. Luna's result does not meet the suite's zero-critical-failure gate. Ling's result does not qualify that route for this suite. Some Ling replies selected the expected scoped values but serialized them with fenced text and Japanese corner quotation marks instead of valid JSON. These are format failures, not evidence that the source meanings were always misunderstood.

## Repairs and follow-up

The Luna scoped-feedback failure revealed an overbroad prompt instruction. It told the model to find task experience for feedback about any earlier work, including the owner's own work that Ada never performed. The instruction now distinguishes an owner's report from feedback about an earlier Ada task. It also asks the model to identify an unresolved gap before repeating an unchanged search. There is no task time cap or search-count limit.

Mixed `interpret_input` and retrieval proposals previously ended interpretation with an error. They now receive an automatic recorded correction. Neither the proposed consequence nor its retrieval runs partially. A regression exercises the real interpreter and persistence worker, observes no first-attempt consequence, and confirms one final note after correction. The focused interpreter suite passed 27 tests.

Fresh follow-up runs used the same oracle, isolated evaluator bundles and new seeds:

| Follow-up | Seeds | Passed | Calls | Result |
| --- | --- | ---: | ---: | --- |
| Luna scoped transfer | 92153, 196882 | 2/2 | 7 | Owner feedback retained within scope; audit exception preserved |
| Luna late old import | 74619, 179348 | 2/2 | 10 | Old intake did not replace the current label |
| Ling late old import | 98113, 202842 | 0/2 | 5 | Intake completed, but one answer omitted a reply and both failed the requested JSON oracle |
| Qwen 3.8 27B free through OpenRouter, full suite | 60293, 165022 | 0/26 | 26 | Provider rate limits or HTTP 400 blocked the first input, so semantic quality was not measured |

Owner configurations remained unchanged in all follow-ups. Luna's four repaired cases passed, while its original timeouts remain recorded. Ling still does not meet the critical gate. Qwen's failed availability probes must not be presented as evidence about its memory reasoning.

The Qwen samples exposed a recovery defect. A provider's rate limit without `Retry-After` ended intake instead of waiting. OpenRouter and Zen now classify HTTP 429 as retryable even without that header. Intake and tasks share the retry classification and delay policy. They retain a provider deadline durably, use a 60-second availability delay when a rate limit supplies none, and preserve the selected route. They do not enable another route or retry privately inside the transport. Authentication, eligibility, missing capability, exhausted credit and unsupported-route errors remain actionable.

Intake stores the next prepared request and its retry deadline in the same transaction. Restart waits for that deadline before dispatch. Task restart revealed a second defect: the old released inference still belonged to its original execution claim, so trying to reuse it under a new claim failed. The coordinator now waits for its saved deadline, retains the original operation, and admits fresh inference with current context. It does not weaken stale operation or external-effect dispatch checks. Startup also recovers older terminal rate limits from recorded model failure evidence, preserving authentication failures and owner Stop.

Six focused regressions cover transport hints, missing hints, durable intake restart, recovery of older intake failures, task restart and recovery of older task failures. Six coordinator recovery and cancellation tests passed. Provider availability fixtures are deterministic tests of retry behavior, not a new live Qwen semantic run. The original Qwen, Ling and Luna failures remain recorded above.

The 300-second bound is a fixture diagnostic deadline for one input, not an owner task execution limit. It reports a failure instead of hiding an indefinitely running test. Retries count toward calls and usage. Model inference and provider latency remain uncontrolled.

## Full gate after repairs

A fresh full Luna run after the scoped-feedback, mixed-tool and rate-limit repairs completed all 26 cases with seeds 117683 and 222412. It passed 25, made 88 real calls and retained the owner configuration. Its one failure returned the valid JSON value `Locker 780` where the request required the exact source label `locker 780`. The answer preserved the location and current source, but it failed the unchanged exact-value oracle. This is a response-format failure in a case tagged routing and stale correction. There were no failures in the rare-instruction, false-transfer or unsupported-confidence cases. Luna still does not meet the strict zero-critical-failure gate.

Median case latency was 60.56 seconds; the slowest case took 237.97 seconds. Summed case time was 1,754.28 seconds with two cases running concurrently. These are observed provider timings for this run, not a promised response time. Run `62716b87-e1b9-4110-b2d9-1dffe166e318` retains every source, attempt, critical result and the exact isolated bundle hashes.

GPT-6.1 Sol was catalogued but not enabled in the owner's configuration for this gate. The evaluator did not enable it. A separate installed self-change evaluation using that model has a different scope and cannot be substituted for this memory gate.

The enabled GPT-6 Sol route completed a fresh full gate with seeds 153173 and 257902. All 26 cases passed across all five critical categories, using 75 real calls. The owner configuration remained unchanged. Median case latency was 60.72 seconds, maximum latency 154.90 seconds, and summed case time 1,635.85 seconds at concurrency two. Run `0d9c3633-5843-4739-a9a7-5153db077e11` retains the results and actual isolated bundle hashes. This qualifies that route for these authored cases; it does not erase Luna's exact-format failure or qualify Ling or GPT-6.1 Sol.

## Reproduce

```powershell
npm run build
node dist/tests/simulate.cjs --live --model codex/gpt-6-sol --history 100 --repeat 2 --seed 19043 --concurrency 2 --timeout-ms 300000
```

Use an exact already enabled model route. The evaluator records route identity, prompt and schema hashes, variants, attempts, usage and task/source traces. `critical-results.json` lists each failure by category instead of averaging it into a general score.

Initial retained run identities:

- Sol: `9a347c46-1b4c-4860-8962-b88d9a0e68b1`.
- Luna: `5f5e57c1-7a76-47af-8b13-0c7f35032c3e`.
- Ling: `fb687a60-12c4-44ee-b73a-ccda8bfd0892`.

Follow-up run identities:

- Luna transfer: `9782bba5-2447-4de7-ac2c-ce58e6623342`.
- Luna late import: `ebe7e442-c280-4534-b33d-2492115d62e4`.
- Ling late import: `319a8b05-4b48-4f9d-bc76-f7c03018572c`.
- Qwen availability failures: `5ed337fd-2fb3-416f-aade-d5fcb21d54ae`.

Raw artifacts live under the local ignored `tmp/simulations` directory. The checked-in report records their results without including credentials or the owner's private knowledge. Fixture source bodies are synthetic. Calls appear in the normal model usage ledger.
