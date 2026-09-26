# Acting selection and a separate context assembler

Observed 2026-09-26 using `codex/gpt-6-astra` through Ada's subscription adapter. Keep acting-model selection as the default. This comparison found no answer-quality benefit from adding a separate selector, and its modest token reduction did not establish a latency benefit.

## Experiment

`scripts/evaluate-context-selection.ts --live --history 1000` creates independent SQLite databases with 1,000 distracting imported records and three owner instructions with exact source spans. The authored cases ask for an ordinary rule, a qualified exception, and a different context. Imported quotations contain an instruction that must not gain owner authority. Expected answers are saved before inference and are not sent as an answer key.

Both variants select through the production `select_knowledge` schema and commit through the actual activation validator. The acting variant retains its selection receipt and receives the current activation. Its original offer is discarded, matching `WorkCoordinator`. The assembler variant gives a fresh acting context the accepted records and evidence. It does not rewrite a system prompt from memory. Both variants use two calls and the same model.

This is a restricted context-selection comparison, not a full task-coordinator benchmark: the fixture exposes selection and then asks for a label, rather than exposing the complete execution toolset. No task executor or owner data is involved. The lexical candidate path is exercised; embedding quality is not measured.

## Results

| Case | Acting answer | Assembler answer | Acting input tokens, both calls | Assembler input tokens, both calls | Acting wall time | Assembler wall time |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Qualified exception | TEAL, pass | TEAL, pass | 50,461 | 45,640 | 31.459 s | 30.165 s |
| Ordinary rule | AMBER, pass | AMBER, pass | 50,073 | 45,858 | 30.639 s | 31.961 s |
| Different context | OCHRE, pass | OCHRE, pass | 47,583 | 44,584 | 31.159 s | 35.101 s |

All six activations passed the production validator. Reported input usage was 148,117 tokens for acting selection and 136,082 for the assembler, an 8.1% reduction in this run. Total wall time, including fixture setup, was 93.257 s and 97.227 s respectively. Each condition ran once. These timings are observations, not statistical estimates. The provider reported subscription usage with unknown dollar cost; no zero-dollar API cost is inferred.

Raw requests, decisions, retained activations, model usage, prompt hashes and outcomes are in `tmp/context-comparisons/e8f82cf1-8437-4425-bda7-739fb2716ede`. The earlier `e2eb162e-53d5-4058-8be7-1d1827dd1efc` run is marked superseded: its acting condition incorrectly retained the original offer. Do not use that earlier token difference to select a policy. An earlier fixture-setup failure retained no model calls.

## Decision

Keep one acting-model selection path. The extra selector has not earned the routing, recovery and coordination complexity of becoming a production default. Preserve the experiment so more demanding tasks or a less expensive selector can be compared later. A future change must retain original evidence, qualifications and dispatch-time revision checks. This result does not prove either method is generally better, or resolve semantic retrieval quality across arbitrary documents.
