# Models, costs and access

[Guide index](../../README.md) · [Provider diagram](../architecture/system-map.md#models-and-tools)

Ada owns context and tool execution. A provider adapter transports requests and responses. Selecting a strong model does not transfer task ownership to that provider.

## A small explicit roster

The OpenRouter roster includes the chosen free default and the owner's affordable paid choices: GLM 5.3 Flash, DeepSeek V4 Flash 0731, Ling 3.0 Flash VL, MiMo V2.6 Pro and Muse Spark 1.3 Contributor. Exact IDs are in `packages/protocol/src/models.ts`. Availability and prices can change; the picker uses current metadata rather than this guide as a price list.

The Codex subscription choices are GPT-6.1-Sol, GPT-6-Astra, GPT-6-Sol, and GPT-6-Luna. Each choice keeps its own identity, discovered image capability, and observed context capacity. An unavailable model stays unavailable even when another model on the account works.

The picker stores a reasoning level for each enabled Codex model. Astra and Sol offer Low through Ultra; Luna offers Low through Max. Medium is the default. Ada sends the selected level on each Codex turn. Other model routes keep their provider defaults.

Enable the models/providers you want, select the default and deliberately choose overrides where offered. Ada never enables a new route simply because another fails. There is no preset spend cap on owner-triggered work. Automatic memory review uses the selected route in bounded batches; external autonomous work is disabled.

## Reading the picker

Rows show maker/provider icons, name, intelligence evidence and input/output prices per million tokens. Prices reflect the configured route, including ranges when necessary. Free, paid, subscription, stale and unknown states are distinct.

An intelligence index is a reported benchmark for a particular model/revision, not Ada's own evaluation of that endpoint. Details retain source and qualifications. Missing comparable evidence remains unavailable; Ada does not invent a score to fill the row.

Opening metadata is not an inference test. **Test selected model** makes a deliberate call through the selected route. A paid selection can incur a charge. The free route checks metadata and service-side zero-price ceilings and disables separately billed options. Repricing or exhaustion cannot silently become paid fallback.

## Current route status

| Route | Implementation and evidence |
| --- | --- |
| OpenRouter | Direct Chat Completions, streaming tools, images, embeddings and accounting implemented; offline conformance passed. Live owner-account verification remains pending in the verification environment. |
| Codex | Supported app-server with exact Astra/Sol/Luna selection, ephemeral structured proposals and discovered image capability. Astra's live conversation, task, compaction/control and image fixtures passed. Sol and Luna each passed a live structured response check; protocol fixtures cover exact selection and substitution rejection. |
| OpenCode Zen | Direct Responses adapter with native continuation and separate credentials. Protocol fixtures pass; the route left the picker because the free tier only works from inside OpenCode itself and the paid route reports insufficient funds on the tested key. Saved Zen routes migrate to the CLI free route below. |
| opencode CLI (experimental) | Free Muse Spark through genuine OpenCode 1.18.33. A supported before-execution plugin permits only reads of the current prompt and images; Ada validates and executes offered tool proposals. Live private-read, webfetch and custom browser-tool attempts reached the hook and had no external effects. Normal text, Ada tool proposal, cancellation and partial-process failure checks passed. The client and its other plugins still have host authority. Requires the verified installed client, Zen key, and current data-use acceptance. |
| Claude / other subscriptions | No completed production connector. The architecture permits more adapters; a subscription is not assumed to be API access. |

Codex requires a supported signed-in ChatGPT account with the requested model. Its own instruction composition remains part of the route; it is not described as raw API equivalence. An account listed by discovery may still fail inference. Sign in again when Ada reports authentication rejection, then retry. Ada does not export OAuth credentials into guessed private endpoints.

The [official app-server documentation](https://learn.chatgpt.com/docs/app-server) describes model discovery and thread/turn requests. Account discovery supplies Ada's exact available identities; a public model list is not a substitute for checking the signed-in account.

Zen's published inventory and zero price do not establish third-party client eligibility. Live probing on 26 September 2026 proved the refusal is enforced server-side per client, not per request shape: identical 403s with Ada, Sophia and CLI-copied headers, keyed, keyless, streaming and non-streaming bodies, and registered session ids, while the genuine CLI on the same key and machine succeeded. The server's own message states the free tier only works from inside OpenCode. Copying the client's fingerprint would be misrepresentation, so Ada does not do it. The legitimate paths are the paid OpenRouter contributor route in the roster above, or running the request through the installed opencode client. The implementation reports the rejection without automatic retries or paid substitution.

The CLI route now intercepts tools through OpenCode's supported `tool.execute.before` plugin hook. Exact prompt/image reads are allowed; other tools are rejected before their bodies run. The later `tool_use` check is an additional check. Ada uses temporary configuration and home directories, so another agent's global prompts and plugins do not become Ada's instructions. Ada rejects a missing hook, an unqualified client version, or a failed process without accepting a partial reply. This policy controls model-requested tools in the verified client. It does not sandbox the client process. See [ADR 0003](../adr/0003-opencode-cli-is-an-experimental-model-route.md) for the measured checks and remaining limits.

## Costs

Open **Costs** for today's and total recorded USD, request counts and a model breakdown. Chat, embeddings, checks and failed/interrupted calls can all contribute observed usage. Late accounting updates the existing request instead of creating another charge.

Unknown and pending charges are excluded from known totals and remain visible. A known zero is different from unknown. Subscription tokens are not converted into an invented dollar amount. Ada's ledger is not your provider's complete account statement.

Embedding configuration is separate. Meaning indexing can incur its own calls; it is not required for lexical search or basic note retention. Changing embedding configuration creates a new generation rather than mixing incompatible vectors.

## Failure handling

Malformed streaming frames, unfinished tool arguments, refusals, limits and post-HTTP-200 errors cannot become executable tool proposals. Conversation and task processing retry dropped connections and unusable output with separate recorded attempts and a capped delay. Another attempt can use more tokens or incur another charge. Authentication, quota and eligibility failures have distinct explanations and may need you to change the route. An interrupted call may have unknown usage even if no usable reply arrived.
