# OpenRouter batch and floor, checked 2026-10-08

## What they do

`:floor` keeps the chosen model and sorts its eligible providers by price. It is the shorthand for `provider.sort: "price"`. It has no fixed discount. The default already favors inexpensive providers, so savings can be zero. Explicit sorting replaces default load balancing, which can trade reliability or latency for price. [OpenRouter routing announcement](https://openrouter.ai/blog/announcements/introducing-nitro-and-floor-price-shortcuts/), [cost guide](https://openrouter.ai/blog/tutorials/how-to-get-the-lowest-cost-llm-inference-on-openrouter/)

`:batch` identifies endpoints for asynchronous processing. It is not a cheaper synchronous chat setting. Submit to `POST /api/v1/batches`, using a base model slug and requests with unique IDs, then retrieve results by polling. The only completion window is 24 hours, and one provider runs each batch. OpenRouter picks the cheapest eligible batch endpoint or accepts a provider allowlist. A model with no batch endpoint returns 400; an incompatible provider allowlist returns 404. [Batch quickstart](https://openrouter.ai/docs/batch-quickstart)

OpenRouter's launch measurements found a seven-minute median and 90% completion within an hour. These are observations, not response deadlines. The token discount is usually 50%, sometimes larger. [Batch launch](https://openrouter.ai/blog/announcements/batch-api/)

## Current price comparisons

Public API observations on 2026-10-08. USD per million uncached text input and output tokens. These compare catalog rates, which can describe different providers. They do not guarantee the same savings against Ada's pinned provider. [Live models API](https://openrouter.ai/api/v1/models)

| Model | Catalog input / output | Batch input / output | Input / output reduction |
| --- | --- | --- | --- |
| GLM 5.3 Flash | $0.15 / $0.50 | $0.06 / $0.20 | 60% / 60% |
| DeepSeek V4.1 Flash | $0.30 / $1.20 | $0.112 / $0.336 | 62.7% / 72% |
| Gemini 3.8 Flash | $0.75 / $3.75 | $0.375 / $1.875 | 50% / 50% |
| GPT-6 Luna | $0.10 / $0.50 | $0.05 / $0.25 | 50% / 50% |
| MiMo V2.6 Flash | $0.14 / $0.28 | No batch variant listed | Not applicable |
| GPT-6.1 Sol | $2 / $10 | No batch variant listed | Not applicable |

GLM shows why the provider matters. Ada's Relace endpoint currently lists $0.04 input and $0.50 output. Its batch variant is served by DeepInfra at $0.06 and $0.20. Batch therefore costs 50% more for input and 60% less for output than Relace. A request with 10,000 uncached input tokens and 1,000 output tokens costs $0.0009 on Relace and $0.0008 at the batch rate, only 11.1% less. Caching changes that calculation. [GLM sync endpoints](https://openrouter.ai/api/v1/models/z-ai/glm-5.3-flash/endpoints), [GLM batch endpoints](https://openrouter.ai/api/v1/models/z-ai/glm-5.3-flash:batch/endpoints)

## Fit for Ada

Ada currently pins selected provider routes. Adding `:floor` while keeping a single provider eligible gives no new provider choice and no automatic discount. A useful cost policy would need an explicitly approved list of tool-capable providers and price caps, preserving the existing fallback policy. Blindly replacing model slugs would be misleading. For the uncached GLM rates above, batch breaks even with Relace at 15 input tokens per output token. More input than that makes batch more expensive; less makes it cheaper.

Batch is worth considering for independent offline work: imported-document summaries, embedding backfills on supported models, and evaluation sets. It is a poor default for conversation replies or Ada's current dreaming loop. Those loops need a model response, tool execution, then another response. Serial batch windows would delay each dependent step. An offline memory-analysis pass with all evidence prepared beforehand could fit, followed by Ada's normal validation before saving changes. This is an architectural recommendation, not an implemented feature.

Batch integration needs durable job IDs, restart recovery, result-to-source mapping, bounded retry and cost accounting. It also needs a way to discard stale results when the owner's selected route or evidence changes. Treat it as a separate background transport, not a picker suffix that silently changes normal chat.

Batch rejects streaming, audio/video inputs and OpenRouter-orchestrated web search. Images and files require supported public URLs. Inputs and results remain for 30 days unless deleted after the batch becomes terminal. Cached-input and non-token charges require their own price comparison. [Batch limitations and lifecycle](https://openrouter.ai/docs/batch-quickstart)

No inference requests were made, no configuration changed, and no local models were loaded during this research.
