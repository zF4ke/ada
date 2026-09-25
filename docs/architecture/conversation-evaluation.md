# Conversation behavior evaluation

Run `npm run evaluate:conversation -- --live` with Ada's local server running. Without `--live`, the command only lists the cases. It uses the currently selected enabled model through Ada's authenticated local model API. It never switches models or enables a paid route. Calls appear in Ada's normal usage ledger.

Each authored case uses a separate temporary SQLite database and the production ConversationInterpreter. Real intake, history, lexical retrieval, consequence validation, memory writes and task creation run there. The task executor is absent, so an erroneous task proposal cannot write files or run a shell. Synthetic sources never enter the owner's conversation or memory. These cases do not exercise configured embedding retrieval.

The initial cases cover natural quiet notes, personal deadline lists, explicit work assignments, quoted commands, mixed notes/work and tentative ideas. Expectations are fixed before the run. They check committed consequences and retained original sources, not merely a model's self-reported understanding.

Reports go to `tmp/evaluations/<run-id>.json` and include code/prompt/schema identity, selected model, each case's result, latency and accounting observations. Isolated databases remain in the reported temporary directory for diagnosis. Reports contain synthetic text and explicit interpretation results, not credentials or private reasoning. A deadline failure means the evaluation did not obtain a result in time; it is not proof that the model would have misclassified the message.

Use `--case <id>` to rerun a named case. `--timeout-ms <milliseconds>` records a different evaluation deadline in the report. Keep the original timeout result when doing so; a longer wait is a different latency condition, not a retroactive pass.

One passing run does not establish semantic reliability. Repeat critical cases with fresh variants, preserve failures, and expand into the long-history scenarios in [the validation plan](validation-plan.md). The owner requested final presentation diagrams only after implementation.
