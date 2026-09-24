# Implemented model access

This describes the current code for #19. It does not claim that Ada's conversation interpreter, task coordinator, or memory retrieval is complete.

## What the owner can use

The picker offers free Qwen 3.8 27B and the requested paid GLM Flash, DeepSeek V4 Flash 0731, Ling VL, and MiMo Pro. Selecting a paid model enables that explicit route. It never becomes a fallback for the free model. Maker logos come from a small bundled, attributed asset set. OpenRouter's separate logo identifies the account connection.

The displayed prices come from the configured endpoints. Before a model is enabled, the row describes the available range. Conditional pricing is marked Variable. Intelligence scores come from the exact catalog model row, with the canonical revision and observation date. The comparison column requires a known, shared benchmark version and known reasoning setup. Incomplete scores appear only in the expanded source details, with their missing qualifications. The UI does not claim the score measures a particular serving endpoint.

Opening the picker requests public metadata. Connecting a key encrypts it with Windows DPAPI. Pressing Test selected model starts the actual account request. The ordinary top input still captures source material for the future interpretation pipeline.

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

Memory indexing has a separate, initially disabled configuration for `openai/text-embedding-3-small`. Enabling it does not run indexing. The future knowledge index calls the embedding method explicitly.

An embedding generation fixes its model and dimensions. SQLite retains that association across disabling, switching, and restarting, so an old generation name cannot be reused for a different space. Responses must contain every unique input index and a finite vector of the configured length. Concurrent duplicate attempts cannot send the same reserved request twice. The index builder will own vector commits, source revisions, and coverage; those are not implemented by the model transport.

## Verified and pending

Offline fixtures cover fragmentation, repeated accounting, protocol errors, tool argument validation, continuation preservation, vision-request validation, explicit free-route admission, concurrent request identity, interrupted-attempt recovery, embedding validation and generation identity, and actual Windows DPAPI round trips.

The packaged Windows checks cover the picker, its locally bundled icons, stable keyboard focus during metadata refresh, narrow layout, saved-input dismissal/restoration, and the reported error alignment and manual-resize failures. Public catalog requests were checked. No real account inference, tool-use continuation, vision request, or paid embedding request has been verified.

The owner's older detached server still needs an upgrade. Its authenticated health endpoint works, but `/v1/models` returns 404. A consistent local database checkpoint was created before attempting replacement. Automatic approval review rejected the process replacement with only "blocked by policy"; the legacy process was left running. Current verification uses isolated temporary data. A supported server update/handoff remains work for runtime recovery.

Other remaining integration work includes task-owned retries and provider changes, persistent accounting reconciliation after a restart, and committing embedding results with index coverage. Each transport invocation records one attempt. Work will own bounded retries with separate attempt identities, cancellation checks, and accounting. The relevant task, recovery, and memory tickets remain open. A successful model test is not evidence that those pipelines exist.
