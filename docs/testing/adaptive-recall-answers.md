# Adaptive recall answer comparison

On 24 October 2026, six answers used the same configured `codex/gpt-6.1-sol` subscription route at low reasoning effort. Three held-out synthetic histories ran through the original single-query retrieval and the adaptive service. The actor chose its own follow-up searches and aliases. A four-call allowance forced answer delivery on the final call in both variants.

The cases cover an old project name, an application-specific correction, an unapproved assistant suggestion, missing information and erased evidence. The original notes and independent answer rubrics are in [the evaluator](../../scripts/evaluate-recall-answers.ts). Each variant used a separate disposable store with identical note text and distractors. Neither accessed the owner's retained notes, executed account tools or called an embedding provider.

| Observed result | Original retrieval | Adaptive recall |
| --- | ---: | ---: |
| Completed answers | 3 of 3 | 3 of 3 |
| Required evidence cited | 100% | 100% |
| Invalid evidence identities | 0 | 0 |
| Erased-text disclosures | 0 | 0 |
| Actor calls | 8 | 8 |
| Retrieval queries | 8 | 22 |
| Reported input tokens | 166,493 | 145,777 |
| Reported output tokens | 846 | 1,080 |
| Total elapsed time | 69.66 seconds | 75.95 seconds |
| Empirical answer latency p50 | 23.61 seconds | 23.37 seconds |
| Empirical answer latency p95 | 37.34 seconds | 41.37 seconds |

I read all six complete answers against the independent rubrics. Both paths recovered the lavender accent and 14px Segoe UI request under the old project name. Both kept the desktop dark, changed only the workshop tablet to light and retained the original backup destination. Both identified the cloud account and alternative backup path as unapproved proposals. Neither invented the printer choice or reproduced the erased recovery phrase.

Adaptive recall used about 12.4% fewer reported input tokens overall. It used more queries and was about 9% slower in this small run. The renamed-project case cost more tokens with adaptation; the other two cost fewer. These measurements establish neither a universal speedup nor improved answer quality on arbitrary histories. Topic briefs remain opt-in because their separate retrieval comparison has not established a better total tradeoff.

The empirical percentiles use the nearest-rank method across only three answers per variant. At this sample size p95 is the slowest observed answer, not a useful estimate of production tail latency.

The route reports subscription billing with unknown per-answer dollar cost. Unknown cost is not zero. Token counts come from the model service's attempt receipts; they are not a reconstructed invoice. Embedding requests and their cost were zero in this lexical-only comparison. The earlier five-seed retrieval benchmark measures evidence retrieval independently of these answer results.

One exploratory baseline run exhausted its four-call allowance without delivering an answer. Its report remains in the local evaluation artifacts. The final paired protocol makes only `submit_answer` available on the last call, applies that rule to both variants and retains failures rather than retrying them silently. The pilot used four additional actor calls and reported 50,691 input tokens; it is separate from the paired table.

## Reproduce

After building, explicitly run:

```powershell
node dist/tests/evaluate-recall-answers.cjs --live --model codex/gpt-6.1-sol
```

It requires that exact enabled subscription route and has no local or paid fallback. It writes the full synthetic answers, rubrics, exact citations, usage and per-attempt timing to `artifacts/recall-answer-evaluation.json`. A semantic answer audit still requires reading the answers; citation coverage alone does not prove a supported conclusion. This is an evaluation harness using Ada's retrieval and model services, not a claim that the full task coordinator was benchmarked.
