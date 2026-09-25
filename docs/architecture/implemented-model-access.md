# Implemented model access

This describes the current code for #19. It does not claim that Ada's conversation interpreter, task coordinator, or memory retrieval is complete.

## What the owner can use

The picker offers free Qwen 3.8 27B and the requested paid GLM Flash, DeepSeek V4 Flash 0731, Ling VL, and MiMo Pro. Selecting a paid model enables that explicit route. It never becomes a fallback for the free model. Maker logos come from a small bundled, attributed asset set. OpenRouter's separate logo identifies the account connection.

The displayed prices come from the configured endpoints. Before a model is enabled, the row previews the first endpoint that selection would enable. Conditional pricing is marked Variable. Intelligence scores come from the exact catalog model row. A reported score remains visible when optional benchmark version or reasoning details are absent; a dash means no score was supplied. Tooltips identify the source and price observation time. The UI does not claim the score measures a particular serving endpoint or that scores with unspecified conditions are directly comparable.

Opening the picker requests public metadata. Connecting a key encrypts it with Windows DPAPI. Pressing Test selected model starts the actual account request. The ordinary top input saves source material and, when a model is connected, starts conversation interpretation.

## Request path

1. The isolated renderer asks the Electron main process to test the selected model. The main process assigns an attempt UUID and sends the fixed test prompt through authenticated loopback HTTP.
2. `ModelService` validates messages and tool definitions, and checks the durable attempt identity. Duplicate delivery returns the existing attempt. Changed input under the same identity fails.
3. `ModelCatalog` refreshes price and capability evidence. Admission requires an enabled model and its configured provider tags. A free call also requires zero-price evidence and service-side zero ceilings. Fallbacks, plugins, and premium service tiers are disabled.
4. The persistence worker reserves the attempt atomically before `OpenRouter` sends the request. The attempt retains the configuration and observed route metadata.
5. The transport parses incremental UTF-8/SSE, streams text and accounting, assembles tool arguments, validates complete tool proposals, and preserves provider continuation separately from visible text. It never runs tools.
6. The service records text, response identity, usage, and the terminal outcome. Missing accounting remains unknown. Repeated usage observations replace fields instead of being added. A known generation ID permits a bounded metadata lookup for later cost, without repeating inference. The desktop keeps observing a terminal attempt while that lookup is pending.

Refusal, output limits, provider failure, interruption, and normal completion remain distinct. A stream without the terminal sentinel is incomplete. On server startup, previously running attempts become interrupted; startup never blindly replays them.

`OpenRouter` owns the HTTP protocol. `ModelCatalog` owns metadata and route admission. `ModelService` owns durable attempt lifecycle and configuration. `ModelCredentials` owns encrypted key storage. The SQLite worker owns atomic persistence. The desktop renders these results and does not contain provider credentials or an agent loop.

## Embeddings

Memory search has a separate, initially disabled configuration for `openai/text-embedding-3-small`. Enabling it starts the knowledge indexer, which embeds exact source passages with separately recorded costs. The basic control explains search by meaning; model and dimensions live under advanced settings.

An embedding generation fixes its model and dimensions. SQLite retains that association across disabling, switching, and restarting, so an old generation name cannot be reused for a different space. Responses must contain every unique input index and a finite vector of the configured length. Concurrent duplicate attempts cannot send the same reserved request twice. The knowledge indexer owns vector commits, source revisions, and coverage, separately from the model transport.

## Verified and pending

Offline fixtures cover fragmentation, repeated accounting, protocol errors, tool argument validation, continuation preservation, vision-request validation, explicit free-route admission, concurrent request identity, interrupted-attempt recovery, embedding validation and generation identity, and actual Windows DPAPI round trips.

The packaged Windows checks cover the picker, its locally bundled icons, stable keyboard focus during metadata refresh, narrow layout, saved-input dismissal/restoration, and the reported error alignment and manual-resize failures. Public catalog requests and live GLM conversation interpretation were checked. The live conversation suite retains a quoted-command schema failure; those results do not establish broad model reliability. Vision and paid embedding inference remain unverified.

Earlier automatic approval review rejected replacement of the owner's running process. The later running server exposes the model API and was used for isolated conversation inference checks. Newly built changes have not been activated in that process. Packaged runtime checks use temporary data; a supported update/handoff remains work for runtime recovery.

Work owns bounded retries with separate attempt identities, cancellation checks, and accounting. Each transport invocation records one attempt. Remaining integration work includes provider changes and persistent accounting reconciliation after a restart. The relevant recovery and memory quality tickets remain open. A successful model test alone does not validate those pipelines.

## Zen direct access

Ada also implements the native Zen Responses protocol for the exact limited free Muse Spark contributor route. Credentials, admission evidence, privacy acceptance, native continuation, and billing holds are separate from OpenRouter. See [the implementation evidence and remaining acceptance work](../research/zen-implementation.md). Live account inference and tool continuation remain unverified; public zero-price evidence does not establish a provider-enforced spending cap.

## Codex subscription access

The [Codex client and conformance report](../research/codex-implementation.md) records a successful GPT-6-Astra subscription tool round trip, steering, interruption and persisted-thread reconciliation. Parent-task integration and complete control validation remain open. It is not advertised as a direct model route.
