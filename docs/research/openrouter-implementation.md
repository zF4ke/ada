# OpenRouter implementation evidence

Checked 2026-09-24 for issue #19. Public documentation and unauthenticated metadata requests only; no credentials, inference, or embedding calls. Availability in metadata does not establish account eligibility or working inference.

## Exact model identities and current metadata

The public [chat catalog](https://openrouter.ai/api/v1/models) contained all five requested IDs. These are observations to refresh at runtime, not constants for pricing or capability decisions. Prices below are the catalog's USD per million input/output tokens, not a promise about the eventual endpoint.

| Request model | Canonical revision | Input / output | AA intelligence index reported by OpenRouter |
| --- | --- | --- | --- |
| `qwen/qwen3.8-27b:free` | `qwen/qwen3.8-27b-20260814` | $0 / $0 | 33.7 |
| `z-ai/glm-5.3-flash` | `z-ai/glm-5.3-flash-20260826` | $0.15 / $0.50 | 41.8 |
| `deepseek/deepseek-v4-flash-0731` | `deepseek/deepseek-v4-flash-20260731` | $0.03 / $0.32 | 34.3 |
| `inclusionai/ling-3.0-flash-vl` | `inclusionai/ling-3.0-flash-vl-20260910` | $0.06 / $0.18 | 24.6 |
| `xiaomi/mimo-v2.6-pro` | `xiaomi/mimo-v2.6-pro-20260921` | $0.435 / $0.87 | 46.3 |

DeepSeek's metadata is text-only. The other four list image input. All five list tools and reasoning, but endpoint capabilities can differ. Preserve the exact revision and variant; do not substitute another DeepSeek or GLM release.

`openai/text-embedding-3-small` is in the separate [embedding catalog](https://openrouter.ai/api/v1/embeddings/models), with 8,192 context tokens and $0.02/M input. Its endpoint tags are `azure` and `openai`. It is paid independently of free chat.

Endpoint metadata is fetched with `GET /api/v1/models/{author}/{slug}/endpoints`. Observed examples:

| Model | Endpoint tags and relevant observations |
| --- | --- |
| Free Qwen | `modelrun/fp4`; zero prompt/completion, discount 0; `supports_tool_choice.none=false` |
| GLM | 31 entries, including `inference-net/fp4`, `deepinfra/fp4`, `z-ai/fp8`; varying prices, limits, and quantization |
| DeepSeek | 30 entries, including `relace/fp4`, `deepinfra/fp8`; varying capabilities |
| Ling | `novita/bf16`, `deepinfra/fp16` |
| MiMo | `deepinfra/fp8`, `xiaomi/fp8`; the former reported status -2 during this check |

These observations come from each model's [endpoint resource](https://openrouter.ai/api/v1/models/qwen/qwen3.8-27b:free/endpoints), using the same URL shape for the other IDs. A catalog entry does not mean every endpoint is healthy.

## Pricing and free-only admission

Endpoint pricing uses decimal strings in USD per token for prompt/completion/cache/reasoning, and separate per-request, image, web-search, and audio fields. `discount` is a fractional multiplier adjustment. `overrides` can change prices for prompt length or UTC windows; later matching entries win per field, inheriting missing values. `min_prompt_tokens` means strictly greater than the threshold. [Endpoint schema](https://openrouter.ai/docs/api/api-reference/endpoints/list-all-endpoints-for-a-model)

The routing API supports `only`, `order`, `allow_fallbacks`, and `require_parameters`. Base provider names match all variants; a full tag targets that variant. `max_price` prompt/completion values are USD **per million** tokens, unlike catalog prices. [Provider routing](https://openrouter.ai/docs/guides/routing/provider-selection)

The request schema defines `max_price` string fields `prompt`, `completion`, `request`, `image`, and `audio`; it does not define independent ceilings for cache or web search. Refusal is available as an assistant message field and streamed delta. [Chat request/response schema](https://openrouter.ai/docs/api/api-reference/chat/send-chat-completion-request)

Ada implementation choices following from these contracts:

- Refresh endpoint evidence before dispatch; retain its timestamp, exact model ID, endpoint tag, limits, and price components with the attempt.
- For free-only calls, retain the exact `:free` variant, admit only verified zero-price endpoints, pin the selected tag, disable provider fallback, and send all supported price ceilings as zero. Never replace a failed free route with paid inference.
- Do not use a discount to turn a paid base price into a durable free guarantee. Reject unknown billable fields and nonzero or unhandled price overrides for free-only routing. Optional absent ancillary fields are distinct from malformed values; the free variant plus explicit route and server-side ceilings provide additional enforcement.
- Do not enable OpenRouter server tools, paid plugins, online suffixes, or presets implicitly. Ada's direct connector emits tool requests for its own harness to handle. A prompt/completion ceiling alone does not prove ancillary services are free.
- Omit `tools` and `tool_choice` for plain chat; `tool_choice: none` is not universally supported.
- Keep paid models available for deliberate selection and show endpoint-aware prices. Report unknown cost as unknown, never $0.

Default-tier requests do not opt into premium tiers unless a tier parameter, tier slug, or variant requests them. Setting `service_tier: default` explicitly avoids ambiguous tier selection. [Service tiers](https://openrouter.ai/docs/guides/features/service-tiers)

## Stream and continuation contract

Chat streams use SSE, including comments and multiline data. Errors can arrive as ordinary JSON before commitment or an SSE `error` under HTTP 200, even before any content. A final usage chunk repeats the terminal `finish_reason`; it is accounting, not a second completion. Continue through usage and `[DONE]`. Cancellation stops processing/billing only on supporting providers. [Streaming](https://openrouter.ai/docs/api_reference/streaming)

Normalized finishes are `stop`, `length`, `tool_calls`, `content_filter`, and `error`; preserve `native_finish_reason` separately. Usage exposes prompt/completion totals, cache/reasoning breakdowns, optional cost and upstream costs. Generation ID allows later accounting lookup. [API overview](https://openrouter.ai/docs/api_reference/overview)

Ada should distinguish successful text, requested tools, refusal, truncation, transport interruption, cancellation, and provider failure. EOF without a terminal outcome must not silently become success. Do not retry a partially received generation automatically or execute incomplete tool arguments. Accumulate tool-call fragments by their index/ID, then validate complete arguments against the offered tool schema. Client tools require the caller to perform the action and return the result, rather than OpenRouter executing it. [Client tools](https://openrouter.ai/docs/guides/features/tool-calling)

`reasoning_details` carries ordered summary, text, or encrypted blocks, with optional ID, format, index, and signature. Streaming delivers fragments in delta arrays. Preserve the sequence and metadata for continuation; do not rearrange or rewrite provider blocks when returning tool results. `reasoning: {exclude: true}` suppresses returned reasoning, not necessarily reasoning computation. [Reasoning contract](https://openrouter.ai/docs/guides/best-practices/reasoning-tokens)

Implementation inference: persist provider continuation data separately from visible answer text and from Ada's knowledge. It is protocol state, not a source of user facts. Keep raw fragments sufficient to reconstruct the supported provider sequence; reject unsupported changes rather than silently dropping signed data.

## Embeddings and accounting

`POST /api/v1/embeddings` accepts a string or batch, dimensions, and `encoding_format: float`. Response items include `index`, `embedding`, and object type, plus model and usage. [Embedding request schema](https://openrouter.ai/docs/api/api-reference/embeddings/submit-an-embedding-request) Embeddings are non-streaming and use their own model catalog. [Embedding guide](https://openrouter.ai/docs/api_reference/embeddings)

Ada validation: map vectors by returned index; reject duplicates, missing/out-of-range indices, wrong vector length, and non-finite values. Bind every batch to its source revisions, exact model, dimensions, and local index-generation identifier. Changing model/dimensions starts a new index generation; never mix spaces. That identifier belongs to Ada and is distinct from an OpenRouter billing generation ID.

`GET /api/v1/generation?id=...` returns actual provider, native token counts, finish information, and `total_cost`. Store it as reported evidence and reconcile accounting when available; failed lookup does not mean free usage. [Generation metadata](https://openrouter.ai/docs/api/api-reference/generations/get-request-&-usage-metadata-for-a-generation)

## Intelligence scores without invented matches

Today's catalog exposes `benchmarks.artificial_analysis.intelligence_index` on the exact model row. Label this **AA intelligence index · via OpenRouter** with source URL, retrieval date, and canonical revision. The payload does not include evaluation date, AA model ID, reasoning configuration, or benchmark version. Those remain unknown; retrieval time is not evaluation time. Scores describe a benchmark, not personal suitability or this endpoint's quantization.

Artificial Analysis offers a free authenticated `/api/v2/data/llms/models` feed, with stable model IDs, slugs, and evaluation fields. It requires an `x-api-key`, allows 1,000 requests/day, and recommends server-side caching. [AA API reference](https://artificialanalysis.ai/api-reference) OpenRouter also exposes an authenticated benchmark endpoint. [Benchmark API](https://openrouter.ai/docs/api/api-reference/benchmarks/list-benchmarks)

Ada should use the existing exact-row mapping rather than fuzzy name matching. If direct AA data is added later, retain a reviewed mapping of precise revision and reasoning configuration; ambiguous mappings remain unknown. Missing scores stay missing. Do not copy scores from a similarly named base model, convert them into percentages, or fabricate a ranking.
