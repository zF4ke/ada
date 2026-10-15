# Conversation behavior evaluation

The evaluation runs authored cases through the production interpreter in separate temporary databases. It checks committed consequences, source retention and task proposals against an independent answer key. Task execution is absent, so an incorrect proposal cannot run owner tools.

`npm run evaluate:conversation` lists cases. An explicit `--live` run uses the selected enabled route through Ada's normal model service and cost ledger. It does not switch routes. Keep local models unloaded; use fake-server tests for local protocol checks.

Cases cover quiet notes, deadlines, work assignments, quoted commands, mixed requests and tentative ideas. `--case` selects a case. A changed timeout is a different latency condition, not a retroactive pass.

Reports retain code, prompt, schema and model identity, outcomes, timing and accounting under `tmp/evaluations`. A deadline failure means no result arrived in time; it does not establish how the model would eventually classify the message.

Repeat important cases with fresh variants and preserve failures. One successful run does not establish semantic reliability or configured embedding behavior. See [validation](validation-plan.md).
