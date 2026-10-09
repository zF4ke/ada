# Native model pipeline audit

This audit follows the reported Muse self-change blockage and GLM provider failures through request assembly, inference, proposals, execution, recovery and progress. It examines source behavior, not just a short successful model reply. The source inspection used no inference or owner-data changes. Subsequent isolated cloud qualifications and test results are recorded separately below.

References were cloned from the official repositories and pinned to Codex `14c8b7771ab2b617a131f5d8e55e98d18e56ed09` and OpenCode `663fbd7573705c13fcb3a4adabf53312e1e3ae59`.

## Findings that warrant fixes

### Codex context errors use a connector-specific code that bypasses shrinking

`apps/server/src/codex/proposal.ts` previously mapped an input-length rejection to `codex_input_limit`, marked retryable. The conversation interpreter and task coordinator shrink only `input_limit`. Consequently, the same oversized Codex input could receive connection retries or schema-correction guidance rather than a smaller projection.

The adapter now returns the common nonretryable `input_limit` contract. Conversation and task context recovery project smaller input while retaining original sources and durable operation receipts. The sanitized Codex adapter fixture checks this classification; context recovery tests cover smaller requests without replaying completed tools.

OpenCode's [retry classifier](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/session/retry.ts) excludes context overflow from transport retries. Its [processor](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/session/processor.ts) returns a distinct compaction outcome. This is the useful contract to adopt.

### A crash before the model record can leave a task permanently recovering

Task execution persists admission and `markSent` before invoking ModelService. `WorkStore.recover()` converts pending operations to uncertain and retains resource claims. At the start of this audit, coordinator initialization reconciled an uncertain model operation only if its ModelAttempt existed and had ended. The missing-record branch explicitly kept uncertainty. A crash between `markSent` and `beginModelAttempt` therefore had no recorded model result to reconcile and could keep the task recovering indefinitely.

Implemented recovery classifies a missing record from a known direct proposal-only connector as interrupted inference with an unknown charge, releases the old inference claim and admits a fresh attempt. It does not claim the provider received nothing or invent a ModelAttempt record. The recorded work result retains the interruption and unknown accounting. CLI and unknown external connectors keep uncertainty for reconciliation.

Five new regression cases admit a model operation, mark it sent, create no ModelAttempt and physically reopen the database. GLM, Codex and fake local routes resume with a new inference identity and their completed read receipt intact. CLI and unknown external routes remain recovering without dispatch. Those cases and the existing interrupted-record restart test passed, six tests total, through an independently bundled test artifact using unchanged worker files. No local inference ran.

## Defects already being addressed in this pass

Rejected native calls now retain their complete assistant continuation and corresponding error receipts before the next inference. A synthetic user correction alone lost native call identity and signed reasoning continuation. Every call in a rejected batch receives an error before any effect executes. Repeated corrections replace generated guidance while retaining prior native calls and receipts. This covers Chat Completions and native Responses output. Completed tool execution failures already returned their durable failed receipts to the model; that existing behavior remains intact.

OpenCode records [tool success and failure against the original call](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/session/processor.ts). Its step-finish handling also retains provider metadata and notes dropped thinking blocks. Adopt the call/result pairing while preserving Ada's separate admission and effect receipts.

Provider admission now permits owner-authorized OpenRouter models to use current eligible endpoints. A stale pinned provider could fail although another provider served the same model. All saved OpenRouter model routes migrate to automatic selection while preserving the chosen model, reasoning and charging policy. Native capability and price checks remain in admission.

Advertised maximum output capacity is not the expected next output. Subtracting Muse's entire output maximum from input planning made ordinary context appear impossible. Planning reserve is now separate from output capacity and adds no generation ceiling. Optional input projection precedes compaction, preserves the exact current source and keeps retrieval references to omitted evidence. Mandatory native history pressure still requests a durable handoff.

Unknown-capacity routes also need recovery after a provider rejects oversized input. Previously task projection returned the same request even when the recovery fraction decreased. Explicit recovery now uses the rejected request's size to reduce optional receipts, without inventing model capacity or limiting the initial request. Exact goals, native call identities and durable evidence survive. Fake coordinator tests prove completion without replaying the executed read.

The full cloud task qualification exposed another source of extra turns. GLM supplied descriptive evidence labels to `finish_task` rather than operation IDs. The evidence field now describes the required reference explicitly, and rejection returns structured successful operations plus a correction instruction. The underlying completion checks remain unchanged and live in a separate module.

Codex's [history manager](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/context_manager/history.rs) estimates content tokens, truncates tool output and replaces the model window during compaction. OpenCode's [compaction module](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/session/compaction.ts) likewise treats compaction as its own operation. Neither implies that Ada should replace its durable knowledge with a model summary.

## Contracts that already fit the design

| Stage | Ada behavior and coverage |
| --- | --- |
| Request assembly | Exact owner source survives bounded optional context. Conversation/task projection and calibration tests cover omitted evidence and input-limit recovery. |
| Tool offer | Native function schemas validate proposals before effects. Knowledge activation initially exposes retrieval tools; full task tools follow activation. Native-tool diagnostic tests cover branch errors and original schema enforcement. |
| Semantic correction | Corrections use a separate counter from transport failures. Existing coordinator tests assert immediate correction, bounded repeated correction context and retained progress. |
| Provider retries | Retry-After takes precedence over backoff. Authentication and capability failures do not retry automatically. Transport retries retain one operation identity and each inference attempt's accounting. |
| Stop | Conversation owns a per-command abort scope. Task commands abort superseded workers. Tests cover cancellation during model polling, a real shell, and Codex delegation. |
| Route changes | Memory review cancels and settles its old inference before adopting the selected route. Triggered tasks retain their task model. Local model changes abort the previous runtime identity. Review-route tests cover settlement and preserved evidence. |
| Durable effects | Admission, execution attempt and receipt remain distinct. Recovery verifies specialized effects rather than replaying uncertain tools. Coordinator recovery and work-store tests cover interruption and superseding commands. |
| Progress | ModelService publishes actual phases and visible plaintext thinking with coalesced writes. Encrypted reasoning stays in native continuation. Task progress still uses durable operation milestones; it should not invent successful work from thinking text. |

Codex's [stream contract](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/codex-api/src/common.rs) and [SSE reader](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/codex-api/src/sse/responses.rs) distinguish output, reasoning, lifecycle and termination. Ada's shared stream and progress modules now follow that distinction. OpenCode's processor stores visible reasoning parts separately from tool results.

## Verification and remaining limits

The full-suite rerun passed 743 automated checks. Additional unknown-capacity regressions reproduced the unchanged retry before the fix and passed afterward. Typecheck passed. These checks use fake local servers and never load a local model.

Disposable cloud tasks ran the real ModelService and WorkCoordinator with all 64 native tools offered. Only reading the scratch fixture and finishing were permitted to execute. Muse completed in two calls in 10.1 seconds. GLM completed under final automatic routing in four calls in 77.2 seconds, including two evidence corrections. There were no schema failures or transport retries. GLM's calls took 11 to 28 seconds, so provider latency remains material. Cost accounting was incomplete for three GLM calls and is not reported as a complete total. These qualifications preceded the last evidence-description clarification; automated tests cover its structured error feedback.

The owner's saved feature task was neither completed nor marked complete by this work. Its context-label feature edits were removed from this pass. Installation and resuming that task through Ada remain the real owner-work integration check.

The shared modules retain Ada's admission, evidence and recovery contracts while adopting the native call/result, context and retry mechanisms from the reference harnesses. Replacing those contracts wholesale would discard working behavior without resolving the protocol mismatches identified here.
