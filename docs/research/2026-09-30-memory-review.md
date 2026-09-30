# Event-triggered memory review, September 2026

Issue #35's live comparison used paired disposable stores with identical evidence and 100, 1,000 or 10,000 background records. GPT-6.1-Sol answered fresh probes with event-triggered review enabled or disabled. The build recorded commit `fc1c2e68198046a4e9cc894fee7b51ef4c7f313b` and source hash `b497ea5fd659002f31fd86d787875cf4dab030f12907bd66e45942f1e040fd42`. No owner data or route settings changed.

The evidence included a corrected verified-report rule, an unchanged exception and a separate Library scope. All 18 answer probes passed. Enabled reviews finished without intervention, cleared all three changed-evidence processing receipts and preserved the exact canonical source hashes. Neither mode missed the tested exception or changed the unrelated scope. Controls also passed, so this comparison demonstrates retained repair rather than an accuracy improvement.

| Background records | Review calls | Review span | Total enabled case | Total control case | Initial scan | Stored links before/after |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 18 | 551.739 s | 679.087 s | 119.586 s | 57.974 ms | 4 / 11 |
| 1,000 | 19 | 507.779 s | 710.131 s | 130.732 s | 348.080 ms | 4 / 9 |
| 10,000 | 22 | 671.216 s | 899.769 s | 147.037 s | 3,614.644 ms | 4 / 13 |

Review span measures the first review call through the last. Total case time includes three fresh answer probes. Enabled cases made 24, 25 and 28 total model calls; each control made six. Node counts stayed at 104, 1,004 and 10,004. Added history links do not establish increased competence or causal credit.

The reviews reported 1,658,511, 1,769,873 and 2,179,523 input tokens, with 7,955, 6,925 and 9,373 output tokens. Subscription accounting did not provide a dollar cost. Native session input accounting can include accumulated context and is not the byte size of one Ada prompt. These runs had substantial review overhead.

Earlier failed samples remain retained. They exposed stale-selection progress loops and an incorrectly authored quotation span. The production repair rejects stale actionable selections, directs the model to exact processing receipts and prevents context activation before repair. The successful comparison did not bypass admission, edit results or complete the review on the model's behalf.

The local result is `tmp/evaluations/memory-review-ad838d61-3fda-4caf-947f-8391659164e7/results.json`, with per-store `trace.json` files. The runner is `scripts/evaluate-memory-reviews.ts`. Source tests separately cover bounded batches, quiet chat, scoped feedback, ambiguous attribution, no-change processing, restart, Stop, erasure and suppression of self-triggered reviews. These authored cases do not certify arbitrary future learning or bounded learned graph growth.
