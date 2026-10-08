# Harness audit, October 8

This audit covers conversation interpretation, task coordination, native tools, generation settings, context projection, stream recovery, attempt persistence, memory review and desktop progress. The reference repositories were cloned and inspected without running their applications. Ada continues to own its tools and durable state.

## Why GLM took minutes

Read-only owner metadata showed a five-minute attempt producing 13195 output tokens, a later attempt producing 8865, and a request with 87538 input tokens. The bootstrap contained 110771 characters. Native reasoning continuation and a large retrieval result expanded subsequent requests further.

Several defects compounded the provider's advertised default of maximum reasoning effort. Conversation inference omitted an output allowance. Optional context scaled with the model's million-token capacity. Tool validation reported unrelated union branches, and semantic commit errors lost the worker's useful explanation. Attempts saved full accumulated output for every text fragment. Conversation and task coordination polled durable attempts every 30 milliseconds.

## Changes

- Conversation requests target 24576 input tokens for optional working context, with 16384-byte bootstrap knowledge and retrieval previews. Current source text, pinned targets, instructions and native call groups remain exact. The target is soft when mandatory content needs more room, while the model's loaded capacity remains the hard limit.
- Normal cloud requests omit an Ada output ceiling and use provider defaults, following Codex's normal Responses request. Automatic memory reviews have a separate 32768-token optional context target. Provider capacity and owner-configured local output settings remain relevant to context budgeting.
- Reasoning is selectable per model, using the levels advertised by the model and every selected provider. Provider default leaves effort unspecified. The saved choice applies to conversation, tasks and reviews. Codex retains its existing owner-selected effort. Local temperature and profile settings remain unchanged.
- Tool errors identify the matching schema variant and expose bounded semantic commit diagnostics. Invalid proposals still have no effects. Statements must point to a note or tentative consequence, never a conversational reply.
- Recovery consumes an already-recorded attempt before changing request projection or generation settings. This avoids redispatching a completed request under a new fingerprint.
- Conversation and task coordination await owned inference completion directly. Stream persistence coalesces output updates at 250 milliseconds, with immediate phase, identity, accounting and terminal updates.
- Native chat and Zen have a 120-second response-header deadline and a separate 120-second stream-idle deadline. An active stream can continue. Stop cancels waiting, and retries retain input and completed tool results.
- Admission refreshes the selected model's catalog entry and endpoint information, sharing concurrent checks for that model. It does not fetch unrelated provider endpoints or embedding metadata. Free routes still recheck zero pricing before every new inference.
- Desktop progress reports preparing, waiting, reasoning, responding, tool proposal, retrieval, validation, correction and retry stages. It includes elapsed time and a retry countdown without exposing private reasoning. Reported chat input usage feeds the existing context wheel.
- Review polling returns the shared public task projection instead of full model transcripts. Canonical task history remains unchanged.
- Ada uses T3 Code Nightly's dark neutral hierarchy while keeping its aqua action, focus and selection colors. Pending status stays in one compact row beside Stop.

## Source comparisons

[Codex generation and progress](codex-generation-progress-2026-10-08.md) records commit `14c8b7771ab2b617a131f5d8e55e98d18e56ed09`. Its explicit stream events, metadata-resolved reasoning and idle timeout informed the shared attempt contract.

[OpenCode native tools](native-tool-efficiency-2026-10-08.md) records commit `663fbd7573705c13fcb3a4adabf53312e1e3ae59`. Its deliberate output allowance, actionable invalid-tool results and compaction informed Ada's generation and correction policies.

[T3 Code Nightly](t3-code-nightly-ui-2026-10-08.md) records tag `v0.0.46-nightly.20261008.2801`, commit `d720210996a514368ba99f4860063110033d93fa`. Its palette and compact activity row informed the desktop pass.

## Verification and limits

Deterministic regressions reproduce oversized context, semantic repair, stalled streams, cancellation, durable recovery, coalesced writes and oversized review payloads. Local protocol tests use fake servers. No local model was loaded or real local inference started.

A genuine GLM qualification used a disposable database, the full Ada conversation schema and deliberately oversized optional history. Its fixture explicitly selected low reasoning with no output ceiling. Retaining a writing preference completed in one call in 6286 milliseconds. A short explanation completed in one call in 5544 milliseconds. Requests used 8689 and 8691 reported input tokens and 122 and 161 output tokens. Both committed evidence-backed replies and created no tasks. Owner configuration was unchanged. These samples demonstrate the corrected path, not guaranteed latency or perfect tool compliance across models.

The complete suite passed 693 tests before the final selected-route admission and Zen timeout additions. Focused checks cover those additions, shared effort metadata, context recovery and the affected adapters. Native Windows fixtures exercise progress, Stop, dismissed history, context usage, reasoning selection, settings, memory and recovery screens with accessibility checks.

[The memory audit](memory-overhead-audit-2026-10-08.md) identifies remaining scale-dependent costs, including exact vector search, lexical candidate collection, necessary evidence expansion, query-cache growth and worker startup. These need corpus measurements before changing correctness-preserving behavior. No approximate search or silent evidence cutoff was added.

This audit fixes reproduced defects and reduces measured overhead. It does not establish that every provider will honor every advertised capability, nor that every future model response will be valid.
