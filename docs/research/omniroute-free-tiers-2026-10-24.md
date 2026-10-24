# OmniRoute free access and setup

Checked 24 October 2026. OmniRoute source was inspected at commit [`5b3be70ba82ce70b59d02e2893afa3d81b6ee88b`](https://github.com/cheaper-inference/OmniRoute/tree/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b), on `release/v3.8.53`. This investigation read public documentation, source and public model metadata, then made two anonymous streaming requests with synthetic data to Kilo. It did not install or start OmniRoute, authenticate provider accounts, change Ada's routes or start local inference. No Ada memory, owner messages, screenshots or account credentials were sent to a provider.

## What the free-token claim means

OmniRoute combines upstream access. It does not supply the advertised token allowance. Its setup guide requires separately eligible provider connections and explicitly allows a fresh installation to have no usable keyless route. Account signup, API keys, approval, billing verification and regional conditions depend on each provider. The router can reduce repeated configuration after those connections exist. [Pinned setup guide](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/docs/getting-started/FREE-TIERS-GUIDE.md).

The approximately 1.62 billion recurring tokens per month is catalog arithmetic across unrelated providers and accounts. It is not a portable balance, entitlement to frontier models, or capacity guaranteed to this owner. The reference distinguishes recurring pools, unknown token caps, signup credits and identity-gated access. Some request quotas are converted into token estimates. [Pinned budget reference](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/docs/reference/FREE_TIERS.md).

These access types need separate handling:

| Access type | What it provides | Setup and accounting |
| --- | --- | --- |
| Keyless free API | A provider accepts eligible requests without an account credential | Still needs an endpoint, eligible model and capacity. Public metadata access does not prove inference works. |
| Account free tier | Limited recurring provider access | Signup and a key. Limits can be shared across models, keys or the organization. |
| Signup credit | A temporary allowance | Consumed once or expires. It cannot fund continuous dreaming indefinitely. |
| Existing subscription | Access already paid for | Authentication and remaining plan quota. It is not newly free inference. |
| Paid fallback | Requests continue on another billable route | Must remain distinct from a strict free-only selection. |

The guide supports these distinctions and warns that `NOAUTH`, `hasFree` and `recurring-uncapped` do not imply unlimited or reliably available service. [Pinned setup guide](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/docs/getting-started/FREE-TIERS-GUIDE.md).

## Concrete problems in the headline inputs

The current public provider documentation already disagrees with important rows in the pinned catalog. Pool deduplication does not correct a stale input.

| Pool | OmniRoute's pinned input | Current primary evidence | Consequence |
| --- | --- | --- | --- |
| LLM7 | 150M tokens/month, based on 5M/day | The provider now documents 100,000 input-plus-output tokens per 24 hours, 60 requests/minute and 250/hour for a free token. It requires a token from its dashboard. [Limits](https://docs.llm7.io/limits), [quickstart](https://docs.llm7.io/quickstart). | At 30 days, the same arithmetic yields 3M, not 150M. The provider may reduce free quotas. |
| xKiro | 150M/month, based on 5M/day | Its current home page advertises 500K/day, or 1M/day after Telegram verification, with account signup and an API key. [Provider home](https://xkiro.com/). | The corresponding arithmetic is 15M or 30M/month. This is not keyless access. |
| Mistral | 1B/month for one organization pool | The source comment relies on a maintainer's September 2 account-console observation. Current public docs confirm Free mode and organization-specific limits, but do not establish a universal 1B allowance. [Usage limits](https://docs.mistral.ai/admin/billing-usage/usage-limits), [subscriptions](https://docs.mistral.ai/admin/billing-usage/subscriptions). | This is the largest headline contributor. The owner's actual console entitlement must be checked before budgeting it. |
| NaraRouter | 210M/month, based on 7M/day | Its public page still shows 7M/day and 15 requests/minute, but also renders the Free plan as out of stock. Signup and a key are required. [Provider pricing](https://router.bynara.id/#pricing). | The page supports the quota claim, not current signup availability. No account or request was tested. |
| Groq | Five 200K/day rows, including Qwen3.6 and a safeguard model | The current free-limit table lists GPT-OSS 120B, GPT-OSS 20B and Qwen3.8 27B at 200K/day each. Qwen3.6 is absent. GPT-OSS Safeguard is a separate safety model. [Groq limits](https://console.groq.com/docs/rate-limits). | General agent capacity should not be equated with the aggregate of every model-specific limit. |

The compared OmniRoute entries are in the [pinned catalog data](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/open-sse/config/freeModelCatalog.data.ts). LLM7 and unverified xKiro alone account for roughly 282M/month of overstatement under the same 30-day arithmetic. With xKiro's verified allowance, the discrepancy is about 267M. These are comparisons of those rows, not a fully recalculated total for the catalog.

The catalog also contains useful corrections. Cerebras is now a signup-credit route rather than a recurring pool. Its own current pricing confirms that the $5 grant requires a valid payment method, expires after 30 days and pauses access when exhausted unless PayGo credits are separately purchased. [Cerebras pricing](https://www.cerebras.ai/pricing).

## The strongest near-zero-account-setup candidate

Kilo's official gateway documentation permits anonymous access to free models and states an IP limit of 200 requests/hour. Its model catalog is public without authentication, and the API documents streaming and function calls. This makes it a credible candidate for a small compatibility trial without another account. It does not establish availability, reliability or model quality. [Authentication](https://kilo.ai/docs/gateway/authentication), [models](https://kilo.ai/docs/gateway/models-and-providers), [API](https://kilo.ai/docs/gateway/api-reference).

An unauthenticated `GET https://ai-gateway.kilo.ai/api/v1/models` succeeded during this investigation. Filtering explicit `:free` IDs and `kilo-auto/free` produced 14 entries. The response advertised the following examples:

| Model ID | Advertised context | Tool parameter | Image input |
| --- | ---: | --- | --- |
| `poolside/laguna-s-2.1:free` | 262,144 | Yes | No |
| `cohere/north-mini-code:free` | 256,000 | Yes | No |
| `recursive/flint-v1.0:free` | 262,144 | Yes | No |
| `dots-studio/dots-3-note-preview:free` | 512,000 | Yes | Yes |
| `nvidia/nemotron-3.5-super-vl:free` | 1,000,000 | Yes | Yes |
| `kilo-auto/free` | 256,000 | Yes | No |

These are catalog claims, not measured intelligence or tested vision. One small North Mini Code tool exchange was subsequently verified below. The complete observed metadata is retained locally in `artifacts/omniroute-kilo-public-catalog-2026-10-24.json`. Zero text-token prices on unrelated audio models were not treated as evidence of anonymous free chat. [Public catalog](https://ai-gateway.kilo.ai/api/v1/models).

Kilo's auto-free catalog description warns that upstream providers may log prompts for service improvement and that it is unsuitable for sensitive or production workloads. NVIDIA free endpoint descriptions explicitly restrict personal or confidential data and describe trial logging. Kilo's published model page carries the same NVIDIA disclosure. An anonymous test must therefore use synthetic inputs, not Ada's retained personal context. Privacy for each non-NVIDIA route still needs confirmation. [Public catalog](https://ai-gateway.kilo.ai/api/v1/models), [Kilo model documentation](https://kilo.ai/docs/gateway/models-and-providers).

The pinned OmniRoute Kilo registry uses `api.kilo.ai/api/gateway` endpoints, while current Kilo docs use `ai-gateway.kilo.ai/api/v1`. The registry does make the provider key optional and permits additional model IDs. The probe below used the documented endpoint; the older endpoint's current equivalence remains unverified. [Pinned Kilo registry](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/open-sse/config/providers/registry/kilo-gateway/index.ts).

### A successful anonymous tool exchange

Two requests to `https://ai-gateway.kilo.ai/api/v1/chat/completions` used `cohere/north-mini-code:free`, streaming enabled and at most 512 output tokens per request. Neither included an Authorization header. The first supplied a synthetic `report_probe` function and requested the integer 7. It returned HTTP 200 with the expected structured tool call. The second supplied a synthetic result and returned HTTP 200 with exactly `synthetic-probe-ok`.

Observed request times were 1,460 ms and 935 ms, about 2.4 seconds combined. No real tool was executed. This proves one direct anonymous native-tool exchange, including the tool-result continuation. It does not establish OmniRoute runtime compatibility, Ada integration, large-context handling, vision, sustained capacity or intelligence on owner tasks. Private-data suitability remains separate. Evidence is retained in `artifacts/omniroute-kilo-tool-probe-2026-10-24.json`; the probe script contains only synthetic inputs.

## What OmniRoute adds and what setup remains

The normal quick start installs and runs a gateway, configures eligible upstream access, creates an OmniRoute client API key and points the calling application at its endpoint. That can simplify several accounts, quota tracking and failover. It is additional setup compared with a direct accountless API. [Pinned quick start](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/docs/getting-started/QUICK-START.md).

The automatic route is not free-only by default. Source defaults are `hidePaidModels: false` and `freeAccessPolicy: "off"`. Strict zero-cost mode is opt-in. It excludes unsupported, uncertain, exhausted or non-hard-stop-guaranteed candidates and narrows eligible account connections before dispatch. This is useful protection, but depends on correct provider metadata and quota evidence. It can leave no route available. Subscription-only routing means using an existing paid plan's allowance, not receiving new free tokens. [Settings defaults](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/src/lib/db/settings.ts#L250-L260), [strict filter](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/open-sse/services/autoCombo/strictZeroCostFilter.ts), [subscription routing](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/docs/routing/SUBSCRIPTION_LADDER.md).

Tool compatibility needs checking per route. The no-auth provider catalog includes browser and local-CLI transports with emulated tool calling. The chat handler has a guard against tool-incapable pinned targets. Those are useful distinctions, not proof that every advertised provider can reliably execute Ada's tool protocol. [No-auth catalog](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/src/shared/constants/providers/noauth.ts), [tool capability guard](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/open-sse/handlers/chatCore/toolCallingRequiredCheck.ts).

Request compression is disabled in the default configuration. Caveman, RTK and related compression are optional transformations. For Ada qualification, leave them disabled so the proxy does not independently rewrite execution instructions, selected evidence or tool results. Ada already owns context projection and retained evidence. Savings claims are not a demonstrated reduction in cost per correctly completed Ada task. [Compression defaults](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/open-sse/services/compression/types.ts#L421-L445), [compression engines](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/docs/compression/COMPRESSION_ENGINES.md).

### Storage and personal context

The credential encryptor protects selected API-key and token fields with AES-256-GCM; it is not whole-SQLite encryption. Without `STORAGE_ENCRYPTION_KEY`, that helper passes values through. The normal CLI's first real run generates and persists a key and tightens data-directory permissions, so a standard fresh CLI launch should not be described as storing credentials in plaintext by default. This source inspection did not test Windows installation permissions. [Encryptor](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/src/lib/db/encryption.ts), [CLI key provisioning](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/bin/omniroute.mjs#L239-L310).

OmniRoute introduces another data directory and optional payload logs. Its architecture describes full request/header/body logging when enabled. Ada's protection does not automatically cover those files or upstream provider retention. A personal-memory deployment would need deliberate logging, storage and provider choices, rather than assuming localhost or free access makes the full route private. [Logging architecture](https://github.com/cheaper-inference/OmniRoute/blob/5b3be70ba82ce70b59d02e2893afa3d81b6ee88b/docs/architecture/ARCHITECTURE.md#L1114-L1158).

## Fit with Ada

Ada's current Local server route is deliberately LM Studio-specific. It accepts loopback `/v1` endpoints, checks loaded instances and the JIT-loading policy, and sends no gateway Bearer credential. Pointing that setting at OmniRoute would not make it a supported gateway route. Do not remove these local-model protections to accommodate a cloud proxy. [Local discovery](https://github.com/zF4ke/ada/blob/042810f5f6bc5fc04b1dc15fb85e4466a2fc3e45/apps/server/src/models/local-discovery.ts), [local execution](https://github.com/zF4ke/ada/blob/042810f5f6bc5fc04b1dc15fb85e4466a2fc3e45/apps/server/src/models/local.ts).

A separate OpenAI-compatible model route could reuse Ada's streaming parser and tool admission. It should identify cloud inference honestly, support optional credentials, expose current model capabilities and price evidence, and keep fallback policy explicit. A direct Kilo route could avoid installing another process for the accountless case. An optional OmniRoute connection would make more sense when the owner wants several independently approved accounts under one endpoint. These are implementation proposals, not shipped features.

## Other practical candidates and limitations

- Groq is a clear account-and-key option. Its current GPT-OSS/Qwen general-chat free rows show 30 requests/minute, 1,000/day, 8K tokens/minute and 200K tokens/day. Organization limits and the actual account's console are authoritative. A large advertised context window does not remove the throughput allowance. This warrants a bounded agent protocol test, not an assumption that it can absorb Ada's full working history repeatedly. [Groq limits](https://console.groq.com/docs/rate-limits).
- Mistral Free mode is worth checking in the owner's console because it supplies the largest claimed pool. Included usage is shared across Studio, API and Vibe. Pay-as-you-go settings determine what happens after it runs out. Do not treat subscription usage and API free usage as independent grants. [Mistral subscriptions](https://docs.mistral.ai/admin/billing-usage/subscriptions).
- Gemini requires an API key and project. Google publishes account/project/model-dependent limits and directs users to AI Studio for exact values, so a fixed monthly amount is unjustified. Its terms also restrict making API clients available to EEA users to paid services. The separate EEA data-handling exception applies paid-service data rules to unpaid quota, so a blanket claim that all Portuguese free-tier prompts are used for training would also be wrong. Eligibility for this personal assistant needs review before enabling it. [Gemini limits](https://ai.google.dev/gemini-api/docs/rate-limits), [Gemini terms](https://ai.google.dev/gemini-api/terms).
- OpenCode's current Console documentation says free-tier chat requires OpenCode, while paid models and Go can be used by other clients. Putting OmniRoute in front does not establish eligibility for Ada's direct requests. Some free models also have model-training or retention exceptions. [Current Console models](https://opencode.ai/v2/docs/console/models/), [Zen privacy](https://dev.opencode.ai/docs/zen/).
- xKiro is a separate account-based gateway, not free access to the Kiro product. Its docs say free-tier exhaustion returns 429 until reset. Paid and premium models have distinct entitlements; the public catalog lists models an unpaid account cannot call. The credentials, privacy, actual served model and route behavior would need qualification before using personal memory. [Access tiers](https://docs.xkiro.com/models/tiers/), [rate limits](https://docs.xkiro.com/api/rate-limits/).

## Assessment

OmniRoute can make several approved provider connections easier to manage. Its free-token headline should not drive Ada's default selection. Two large numeric inputs are already stale, the largest pool is account-console evidence, and useful keyless routes impose privacy and availability limits.

The synthetic Kilo exchange demonstrates a genuine accountless free route. My recommendation is to qualify a direct, explicit free-model route first for non-sensitive work, with no paid fallback, then consider OmniRoute if managing several approved providers warrants the extra service. Keep Auto Free away from Ada's personal-memory workload unless its data handling is appropriate and explicitly chosen. A public-work mode would need to withhold personal context and sensitive tool results, not merely hide notes from the UI. Broader protocol and task-quality evaluation remains outstanding; installing a gateway cannot establish it.
