# Zen direct integration

Observed 2026-09-25 for the Zen connector implementation. Context: `provider-selection.md` at Sophia research baseline `2b5bd7ea747840a8129cc961cdc922cd7f3173e1`. Public documentation, unauthenticated catalog GET and source inspection only. No credentials, account storage, private endpoints or inference requests were accessed. Source revision: [OpenCode 6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef](https://github.com/anomalyco/opencode/tree/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef). Source behavior is not proof that the deployed gateway uses that revision.

## Route and free eligibility

Prioritize exact model `muse-spark-1.3-contributor-free` with `POST https://opencode.ai/zen/v1/responses`. The ordinary `muse-spark-1.3` is a separate paid route. Zen's current endpoint table selects Responses for the free model; the price table says free input, output and cache reads. The offer is explicitly limited-time, without a calendar expiry. Its privacy exception permits using prompts and completions to train future Meta models. `store:false` is not evidence of opting out of that policy. [Zen endpoint, pricing and privacy documentation](https://opencode.ai/docs/en/zen/)

The [public catalog](https://opencode.ai/zen/v1/models) currently includes both Muse 1.3 and 1.2 contributor-free, paid Muse siblings, MiMo-V2.6-Flash Free, MiMo-V2.5 Free, Ling, Nemotron, Jev, Space Bunny and DeepSeek free IDs. This is inventory, not permission to enable them. The response contains only `id`, `object`, `created`, `owned_by`. It supplies no prices, expiry, context limits, capabilities, data-use policy or account quota. The source generates `created` from the current clock; it is not a model release or pricing timestamp. [Catalog builder](https://github.com/anomalyco/opencode/blob/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef/packages/console/app/src/routes/zen/util/modelsHandler.ts)

Public typed price metadata exists at [models.dev/api.json](https://models.dev/api.json), under `opencode.models["muse-spark-1.3-contributor-free"].cost`. The observed values are `input: 0`, `output: 0`, `cache_read: 0`. Its [exact TOML source](https://github.com/anomalyco/models.dev/blob/34c9793e4e84ff839a0c15bb605d143a482477f1/providers/opencode/models/muse-spark-1.3-contributor-free.toml) provides an immutable baseline. This is published metadata, not the deployed billing configuration: Zen's [configuration loader](https://github.com/anomalyco/opencode/blob/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef/packages/console/core/src/model.ts) reads private `ZEN_MODELS` resources. Those resources were not accessed. The TOML also warns that its capability metadata follows Muse 1.2 pending public 1.3 specifications; do not treat every listed modality or limit as tested.

No documented public typed privacy/expiry contract was established. Account-authenticated catalog handling can differ from the public list; this investigation did not exercise it. [Models route](https://github.com/anomalyco/opencode/blob/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef/packages/console/app/src/routes/zen/v1/models.ts)

Implementation recommendation: store a reviewed attestation containing exact route/model, price evidence, privacy text/hash and acceptance, checked time and a locally chosen review deadline. The deadline is Ada's freshness policy, not a claimed vendor expiry. Before dispatch require matching catalog presence, current attestation and accepted data use. Failed fetch, changed terms, stale evidence or unknown pricing means unavailable. Never infer zero cost from `free` in an ID or switch to a paid sibling. This cannot guarantee that price remains unchanged between checking and charging. A strict guarantee of no charge requires a provider-enforced zero-spend constraint or stronger provider contract; neither was established here.

An implementable fresh evidence check can combine the catalog, models.dev and the official English [Zen MDX source](https://raw.githubusercontent.com/anomalyco/opencode/dev/packages/web/src/content/docs/zen.mdx). Fetch that source as text, never execute MDX. Parse section headings and Markdown tables; require exactly one endpoint row matching the exact model ID and Responses URL, then exactly one matching display-name row under Pricing whose Input, Output and Cached Read cells are `Free`. Cached Write is currently `-`, meaning no affirmative price evidence for that category; do not interpret it as zero. Require models.dev's known cost fields to be finite numeric zero; reject new or unrecognized pricing fields until reviewed. Extract the exact model's limited-time paragraph and its Privacy exception, plus the surrounding privacy introduction. Normalize whitespace only, hash the relevant text, and compare with the owner's accepted terms revision. Missing, duplicate, ambiguous or structurally changed sections fail closed. A changed section requires review, not a model guessing whether the change is harmless.

Store retrieval time, ETag/Last-Modified when available, parser version and the matched evidence. Use a short explicit local freshness interval and revalidate after expiry; a frozen Git commit supplies a fixture, not fresh production evidence. This check is implementable without inference or account access and can detect published changes. It cannot prevent an unpublished or concurrent billing change, establish quota eligibility, or turn the limited-time offer into a guaranteed entitlement. The MDX layout is inspectable but not promised stable, so parsing failures should explain which evidence needs refreshing.

## HTTP and account boundary

Send JSON with `Authorization: Bearer <configured key>` and `Content-Type: application/json`. The public route extracts the bearer token and reads `model` and `stream`; it selects the full Zen catalog and Responses format. [Responses route](https://github.com/anomalyco/opencode/blob/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef/packages/console/app/src/routes/zen/v1/responses.ts)

Gateway source reads `x-opencode-session`, `x-opencode-request`, `x-opencode-client`, `x-opencode-project` and `User-Agent`. Ada currently sends its own client identity and opaque task/attempt identifiers. Their presence in source does not establish which fields or formats the deployed service requires. The gateway derives account details from authentication. Some requests proxy to a separate inference service whose deployed policy this source inspection cannot establish. The owner later requested compatibility-header testing; see the follow-up comparison below. [Gateway handler](https://github.com/anomalyco/opencode/blob/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef/packages/console/app/src/routes/zen/util/handler.ts)

The same handler maps rate/free/subscription limits to HTTP 429 and may supply `retry-after`; auth, credits and model errors can share HTTP 401, while region/data policy errors use 403. Preserve structured error type rather than classifying by status alone, without reflecting arbitrary provider text. No supported account quota preflight endpoint was established. The Go usage route is not evidence of a Zen free quota API. Report remaining quota as unknown. Production calls do not automatically retry eligibility rejections.

## Native continuation

Use flat function tools and native call/result items, not Chat Completions messages:

```json
{
  "model": "muse-spark-1.3-contributor-free",
  "stream": true,
  "store": false,
  "input": [{"role":"user","content":[{"type":"input_text","text":"Read the note"}]}],
  "tools": [{"type":"function","name":"read_note","description":"Read one note","parameters":{"type":"object","properties":{"id":{"type":"string"}},"required":["id"],"additionalProperties":false}}]
}
```

The next request carries the original input, ordered native response output items, then `{"type":"function_call_output","call_id":"<returned call_id>","output":"<tool result>"}`. Preserve the separate item `id`, `call_id`, function name and JSON-string arguments. Preserve any continuation-relevant reasoning/encrypted data separately from display text. Do not flatten output into an assistant string. Do not send opaque continuation to another provider. The upstream client implementation supports these item types and defaults to `store:false`; its stored-item and encrypted-reasoning handling deserves fixture coverage. Zen-specific support for every reasoning option, `previous_response_id` and stored references remains untested. Prefer explicit native history for the initial adapter; fail if required state cannot be replayed faithfully. [Native Responses codec](https://github.com/anomalyco/opencode/blob/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef/packages/llm/src/protocols/openai-responses.ts)

## Streaming and accounting

Handle `response.output_item.added`, `response.output_text.delta`, `response.function_call_arguments.delta`, `response.output_item.done`, reasoning events, `response.completed`, `response.incomplete`, `response.failed` and top-level `error`. Assemble calls by item identity and preserve `call_id` for results. Validate complete arguments before proposing execution. A text delta or argument delta is never completion. Treat incomplete output distinctly and EOF without terminal evidence as interrupted/unknown. The codec above provides source evidence for these names; this was not a Muse stream test.

Zen appends an SSE `event: ping` with `{"type":"ping","cost":"..."}` after the upstream stream ends. Therefore `response.completed` may precede accounting. Emit one semantic terminal outcome, then allow a bounded drain for cost. Do not stop reading immediately at completion or count the trailer as another model completion. Missing trailer means cost unknown, not zero. [Cost chunk builder](https://github.com/anomalyco/opencode/blob/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef/packages/console/app/src/routes/zen/util/provider/provider.ts), [gateway stream handling](https://github.com/anomalyco/opencode/blob/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef/packages/console/app/src/routes/zen/util/handler.ts)

The trailing `cost` is a USD decimal string in the inspected implementation. `calculateCost` computes cents; `calculateOccurredCost` divides `totalCostInCent` by 100 and formats eight decimal places for balance billing, otherwise returning `"0"`. Internal storage separately converts cents to microcents, which are not the trailer units. Thus a zero trailer indicates no Zen balance charge under this code, not necessarily zero resource use or no BYOK charge. Preserve the raw string and parse with decimal-safe arithmetic. [Cost calculation and trailer call](https://github.com/anomalyco/opencode/blob/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef/packages/console/app/src/routes/zen/util/handler.ts), [internal unit conversion](https://github.com/anomalyco/opencode/blob/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef/packages/console/core/src/util/price.ts)

Retain native usage totals and detailed cache/reasoning counts without double-counting subsets. [Usage parser](https://github.com/anomalyco/opencode/blob/6df0d5d951e0bb8c82dd1a7f9315eff4efd7f1ef/packages/console/app/src/routes/zen/util/provider/openai.ts)

## Offline acceptance cases

Test fragmented UTF-8/SSE, interleaved calls with different item/call IDs, native output replay, empty/delayed arguments, malformed JSON, duplicate terminal events, error after HTTP 200, incomplete output, abrupt EOF, trailing cost ping and absent accounting. Assert no execution from incomplete calls. Test stale/missing pricing and privacy evidence, catalog removal, 401 structured types, 403 eligibility rejection and 429 retry-after. No paid fallback, automatic reload, credential discovery or forged identity belongs in these tests. A later explicitly authorized live tool round trip remains necessary to establish Muse-specific compatibility and account eligibility.

## Implementation checkpoint

### Live rejection reported by the owner

On 2026-09-25 the owner's Muse Spark 1.3 test returned HTTP 403 with `FreeTierError`. Direct access from Ada is therefore rejected for this tested route, not verified working. First-hand [Headroom reproduction for the same model](https://github.com/headroomlabs-ai/headroom/issues/3656) records the corresponding upstream message: "OpenCode's free tier can only be used from within OpenCode". Its same-account comparison succeeds inside unmodified OpenCode. This is evidence of a client restriction, not a reason to replace the key or assume a quota reset will fix it. The public free listing did not establish third-party eligibility.

Ada maps this exact status/type to a concise explanation and does not retry it automatically. It does not switch to the paid sibling. The attempt's cost remains unknown because no accounting was returned; that label does not establish a charge. The error-message regression uses a fixture and does not establish successful live inference. Supported access that preserves Ada's own runtime remains unresolved.

### Follow-up request comparison

The owner reports that Sophia 5 previously worked and points to a User-Agent workaround. Inspecting its current local adapter found `Sophia/5.0.0` and `x-opencode-client: sophia`; the earlier committed adapter used the OpenAI SDK defaults. A diagnostic using Sophia's actual current adapter and installed SDK, with only its session/signal helpers isolated from the application, also received 403 `FreeTierError` with Ada's configured key. This does not establish what the owner's earlier working deployment sent or whether it used the same key. Reading the local Sophia environment file stalled, so its key was not compared or copied.

Small synthetic probes on 2026-09-25 tested Ada's header, Sophia's current header, the SDK default, and an OpenCode-compatible header. The owner supplied [Hermes issue 7309](https://github.com/nesquena/hermes-webui/issues/7309), whose proposed keyless route omits Authorization. That variation also returned the same 403 here. A newer [Pi direct connector](https://github.com/Aymendje/pi-opencode-direct/blob/main/src/provider.ts) adds structured session/request identifiers, a project header and a matching client-request affinity header. Testing that combination with a configured key and with the public bearer, using both streamed and non-streamed requests, still returned 403. No successful inference, charge, or deployed fix is established by these probes. No production identity changes were made on the strength of a failed workaround.

The exact cause beyond the reported client restriction remains unresolved. Do not infer that Sophia never worked, or that a particular upstream patch caused this, from these results.

### Implemented mechanisms

The direct connector, separate Windows-protected key, native continuation, model picker connection and public-evidence admission are implemented. Ada retains tool execution. Native text and accounting observations survive cancellation; executable proposals require validated completion. The stream drains for at most 1.5 seconds after completion to collect the Zen cost trailer. Missing or contradictory accounting remains unknown. Raw decimal cost and native token details are retained.

Admission refreshes the three public sources and requires the accepted privacy revision. The revision includes the full privacy section so newly added global terms cannot keep an old acceptance. Revocation cancels active Zen attempts and pending requests recheck policy at dispatch. A detected charge blocks further Zen calls immediately, persists the block, and can recover it from unreviewed charged attempts after a configuration-write failure. Explicit billing review rechecks published evidence before re-enabling the route.

Offline fixtures exercise the native tool round trip and failure paths. A public GET check on 2026-09-25 verified the parser against current metadata and documentation without credentials or inference. Live account eligibility and model quality remain unverified. There is still no provider-enforced zero-spend guarantee. Opaque native state cannot cross model routes; canonical reconstruction on an intentional route change remains unfinished.


### Streaming comparison, 2026-09-25

The merged [Headroom fix](https://github.com/headroomlabs-ai/headroom/pull/3659) isolates a proxy rewrite from streaming Responses to non-streaming JSON. Preserving the original stream restored that reporter's OpenCode CLI request. Ada already sends `stream: true`, and the earlier live streaming controls also returned 403. This fix therefore does not establish a remedy for Ada. No production identity or route changed in this follow-up.

OpenRouter publishes [SDKs and agent tooling](https://github.com/OpenRouterTeam). Those repositories are separate from OpenCode Zen and do not provide Zen's eligibility implementation. The direct Zen success criterion remains unmet.
