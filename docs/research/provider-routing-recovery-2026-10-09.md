# Provider routing and recovery

The owner authorized automatic provider selection for a chosen OpenRouter model on 2026-10-09. This changes the earlier single-provider policy, while preserving the selected model and its free or paid charging choice. No alternative model is enabled by this change.

## Admission defects reproduced

Fake catalog tests demonstrated three problems. Multiple enabled providers still received `allow_fallbacks:false`. An unavailable or incompatible first provider blocked a healthy enabled backup. A changed-price free provider blocked another enabled provider that was still verified free.

Manual selection now filters the enabled list to currently serving, tool-capable endpoints with verified input/output pricing. It preserves the owner's order and enables fallback only when more than one eligible provider remains. Free routes additionally require every charge to be verified zero and retain zero-price request caps. Configured embedding-provider lists follow the same fallback boundary without enabling unconfigured providers.

Automatic selection reads the currently serving model endpoints rather than a saved provider pin. It enables provider fallback and requires support for requested parameters. It sends no `only`, `order` or `sort` restriction. Current metadata must still establish eligible capability and price evidence before Ada dispatches. Free charging remains protected by zero-price caps.

OpenRouter documents `order` as preference order, `only` as a provider allowlist and `allow_fallbacks` as backup-provider permission. Its default load balancing prioritizes providers without recent outages, weights stable providers by price and uses remaining providers as fallbacks. Explicit sorting disables this load balancing, so Ada keeps the default strategy for automatic routes. [Provider routing](https://openrouter.ai/docs/guides/routing/provider-selection)

## Availability is not a generic 404 retry

OpenRouter's current error protocol provides `error.metadata.error_type`. Ada recognizes `provider_unavailable` and `provider_overloaded` as temporary availability failures. HTTP and streamed errors use the same classification. A typed transient failure can enter Ada's bounded retry workflow; a generic 404 or `not_found` remains nonretryable. This avoids repeatedly calling a missing model or blocked route. [Typed error protocol](https://openrouter.ai/docs/api_reference/errors-and-debugging)

The body reader remains bounded to 16 KiB and two seconds. Provider messages, raw metadata and echoed inputs never appear in the displayed error. Retry delay accepts only a safe parsed value.

The GLM public endpoint inventory on 2026-10-09 listed Relace, Novita FP8 and GMICloud FP8 with status zero and native tools/reasoning support. DeepInfra FP4 had negative status at the same observation. Catalog availability does not prove that an actual request will succeed. [GLM endpoints API](https://openrouter.ai/api/v1/models/z-ai/glm-5.3-flash/endpoints)

## OpenCode comparison

The inspected OpenCode source at commit `663fbd7573705c13fcb3a4adabf53312e1e3ae59` separates retry classification and backoff. Its session policy stops after five retries, uses exponential delay with jitter, and honors retry headers. These mechanisms are useful references. Ada keeps its own durable attempt recording and retry budget rather than adopting OpenCode's session loop. [OpenCode retry source](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/session/retry.ts)

## Verification

Seven isolated routing tests and five error-classification tests passed after failing reproductions. They cover automatic selection without a stale pin, manual fallback boundaries, unhealthy/capability/pricing exclusions, free-price protection and typed versus ambiguous availability errors. These tests use fake transports. They establish request policy and classification, not a genuine provider conversation.

No owner configuration was changed and no local model or inference process was started for this work.
