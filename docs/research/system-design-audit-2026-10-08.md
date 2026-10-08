# Ada system design audit, 8 October 2026

The review covers desktop startup and connection ownership, conversation state and cancellation, model request budgeting, task admission and recovery, memory review scheduling, schema compatibility, and the main desktop destinations. It builds on the [October 3 harness audit](harness-architecture-audit-2026-10-03.md). It is an implementation and fault-test review, not a proof that every model decision or inferred memory is correct.

Ada's architecture still makes sense. Model adapters return proposals; Ada validates them and its own runtime executes admitted operations. SQLite owns source retention, claims, revisions and receipts. A provider response cannot substitute for an observed tool result. Conversation and independently continuing tasks remain separate. Those decisions are worth keeping.

The changes introduce small modules for startup ownership and status, reply cancellation, conversation bootstrap and schemas, context usage, task token calibration, review cadence and historical sampling. They keep lifecycle ownership in the interpreter and coordinator. Shared storage compatibility policy replaces duplicated current-schema numbers. There is no new competing execution loop or generic middleware framework.

## Reproduced faults and repairs

| Area | Observed fault | Repair and evidence |
| --- | --- | --- |
| Login | An eight-second readiness limit reports failure while a real server continues starting. A crashed server gets the same vague error. | Ownership-aware startup distinguishes authenticated readiness, progress, exit and bounded stalls. Delayed actual-server startup completed after 10.7 seconds; corrupt storage produced its actual exit failure in about one second. |
| Concurrent login | A startup pipe can close between discovering its owner and joining that owner. | EOF and expected ownership transitions release the probe and permit bounded reacquisition. A deterministic regression previously stalled, then completed after the repair. |
| Headless server login | The ordinary login role loads manager code and can show a modal failure, including an intentionally stopped server. | A dedicated headless entry skips stopped or uninstalled servers and retains sanitized outcomes. Explicit manager and engine handoff roles keep their existing behavior. |
| Diagnostics | A progress-status write failure can prevent a healthy server from starting. | Diagnostic progress is best effort; authenticated health establishes readiness. |
| Reply Stop | The desktop has no way to end an interpretation or its retry deadline. | Stop records an owner-ended interpretation before aborting that reply's signal. Source text survives; late consequences cannot commit. Pending, active, late-result, retry-wait, restart and next-message tests exercise the actual persistence worker. |
| Context visibility | Retained history looks unbounded, while the actual per-request projection is hidden. | The wheel reports the latest selected-model request, its context/output budget and included source count. Exact request-scoped provider counts replace explicit estimates. Source text and tool arguments never leave through the usage endpoint. |
| Dismissed history | Excluding dismissed messages from normal pages also makes them unavailable after reopening. | A separate included-ID page reads retained dismissed messages. Restore operates on saved dismissal state and refreshes the conversation. Both paging paths remain bounded. |
| Review queue | A waiting hidden review prevents future batches; the interface labels it queued and omits Continue. | Blockage and recovery are visible. Durable policy bounds new-evidence batches and rotates older evidence. Foreground work preempts review inference. |
| Schema compatibility | Storage accepts schema 20 while checkpoints and home transfer still reject it. | Shared schema policy covers build metadata, storage, checkpoints, restore and transfer. Actual engine candidate and rollback fixtures pass after the correction. |
| Task budgeting | A real local review makes valid native tool calls, then a fixed byte estimate rejects its next request despite measured input around 8–9K tokens. | Recent request-scoped message measurements feed projection and pressure checks. New tool schemas retain their own conservative estimate. Model, route, settings, limits and system instructions constrain reuse. |
| Review instructions | Autonomous review receives owner-task instructions for permissions, shell/workspace actions and tools it cannot use. | Purpose-specific composition keeps shared identity, knowledge and writing guidance, with a separate native review/finish contract. Owner-task instructions remain unchanged. |

The [startup audit](startup-reliability-2026-10-08.md) records launch ownership and failure boundaries. The [memory audit](system-memory-audit-2026-10-08.md) records scheduling defaults, evidence rules, real-model qualification results and remaining uncertainty. A unit-test pass alone does not qualify dreaming.

## Overhead and retained history

The conversation-page fixture grows through 100, 1,000 and 10,000 retained inputs. A 100-message page stays around 31 KB and takes about 1.4 ms in this run. This is a storage projection measurement, not a benchmark of the full application with 10,000 tasks or imported documents.

Each new interpretation starts with up to 12 earlier sources, later follow-ups and relevant memory. The selected model's effective context and output allowance bound the request. Optional context has explicit omission references; the exact current source and native tool-call groups stay intact. Ada can retrieve older sources through `conversation_history`. Task working history uses a separate handoff and durable operation references.

Context metadata refreshes on conversation handling or model-setting changes, rather than every background task event. Dismissed paging uses the existing bounded merge policy. Background review polls storage every five seconds; a poll is not an inference call. One automatic batch runs at a time, with defaults of eight trigger records and sixteen model calls including retries. New-evidence batches wait at least two minutes and thirty seconds after the latest accepted owner message. Historical revisit samples run daily when higher-priority work is clear.

The initial real local-model probe spent 56 seconds on one inference and reached a 2,048-token output cap. That cost dominates the measured millisecond storage operations. Model output settings, schema size, invalid-tool repair and cancellation matter more than reducing one timer interval. A larger output allowance still needs a genuine completed tool workflow before adoption.

## Remaining limits

The desktop task projection removes large model continuations, but still reads all owner tasks and their clocks. Its cost can grow with the task archive. A future task-history pagination interface and one clock projection should address that growth without silently hiding retained tasks. This audit does not claim every archive query is constant-time.

Task token calibration expires, stays bounded and never survives a coordinator restart. An arbitrary external template or backend replacement under an unchanged local alias is not fully observable. Images also need native token-count evidence before byte estimates can be treated as accurate. Provider input-limit recovery remains necessary.

The call allowance is not a daily currency quota. New reviews follow the selected route; existing reviews retain their captured model. Selecting a paid route can make later automatic inference paid. The owner's configured OpenRouter embedding route remains separate from local generation. A disposable review with embeddings disabled and local inference costing zero does not establish that every owner retrieval is free.

Daily revisit rotates a sample, not the entire archive each day. Evidence citations and stale-revision checks protect provenance; they do not prove a relationship is useful or that Ada has improved its behavior. Long-term memory quality needs independent outcome cases, including conflicting feedback and reasoned no-change reviews.

The owner stopped further local-model loading because the evaluation made the PC lag. The evaluation's Qwen instance was unloaded, LM Studio reports no loaded models, and its application remains available. Local inference and the existing local review's resumption remain deferred. A disposable GPT-6.1-Sol review using the latest prompts completed in eight calls and retained a contradiction insight citing both original source revisions. One fixture does not establish long-term memory quality.

The unavailable Qwen free route now migrates to the explicit OpenRouter free-models router. A real Ada reply completed in one call at an observed $0. Router admission verifies fresh zero-price metadata and forbids paid fallback. Variable model capacity remains unknown, and token calibration cannot reuse measurements across its changing served models. The [free-route research](openrouter-free-route-2026-10-08.md) records qualification and rejected alternatives. GPT-6-Sol is retired in favor of 6.1-Sol while preserving existing 6.1 settings.

The native desktop pass verified narrow settings, reply cancellation, restored dismissed history, compact thinking, flat warnings and the context wheel directly beside Send. Actual packaged login fixtures passed cold, warm, concurrent, intentionally stopped and corrupt-storage cases. Final package checks are recorded below after qualification. Installation preserves credentials, retained sources and local settings, with only the authorized retired-route migrations. No output-cap increase was adopted from the unsuccessful probes.
