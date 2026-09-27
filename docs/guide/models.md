# Models, costs and access

[Guide index](../../README.md) · [Provider diagram](../architecture/system-map.md#models-and-tools)

Ada owns context and tool execution. A provider adapter transports requests and responses. Selecting a strong model does not transfer task ownership to that provider.

## A small explicit roster

The OpenRouter roster includes the chosen free default and the owner's affordable paid choices: GLM 5.3 Flash, DeepSeek V4 Flash 0731, Ling 3.0 Flash VL, MiMo V2.6 Pro and Muse Spark 1.3 Contributor. Exact IDs are in `packages/protocol/src/models.ts`. Availability and prices can change; the picker uses current metadata rather than this guide as a price list.

The Codex subscription choices are GPT-6-Astra, GPT-6-Sol and GPT-6-Luna. Each choice keeps its own identity, discovered image capability and observed context capacity. Selecting Sol or Luna does not dispatch Astra. An unavailable model stays unavailable even when another model on the same account works.

The picker stores a reasoning level for each enabled Codex model. Astra and Sol offer Low through Ultra; Luna offers Low through Max. Medium is the default. Ada sends the selected level on each Codex turn. Other model routes keep their provider defaults.

Enable the models/providers you want, select the default and deliberately choose overrides where offered. Ada never enables a new route simply because another fails. There is no preset spend cap on owner-triggered work. Autonomous initiation is disabled.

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
| opencode CLI (experimental) | Free Muse Spark through the installed genuine client. Ada writes a temporary prompt and image files, runs `opencode run`, then reads JSON output and usage. Text, images and Ada tool proposals work. A live request on 26 September 2026 completed at reported $0, and a second request produced a validated `add_numbers` proposal with a matching continuation. OpenCode's own built-in tools can run before Ada sees their events, so this route does not provide Ada's usual execution boundary. Requires the installed client, Zen key, and current data-use acceptance. |
| Claude / other subscriptions | No completed production connector. The architecture permits more adapters; a subscription is not assumed to be API access. |

Codex requires a supported signed-in ChatGPT account with the requested model. Its own instruction composition remains part of the route; it is not described as raw API equivalence. An account listed by discovery may still fail inference. Sign in again when Ada reports authentication rejection, then retry. Ada does not export OAuth credentials into guessed private endpoints.

The [official app-server documentation](https://learn.chatgpt.com/docs/app-server) describes model discovery and thread/turn requests. Account discovery supplies Ada's exact available identities; a public model list is not a substitute for checking the signed-in account.

Zen's published inventory and zero price do not establish third-party client eligibility. Live probing on 26 September 2026 proved the refusal is enforced server-side per client, not per request shape: identical 403s with Ada, Sophia and CLI-copied headers, keyed, keyless, streaming and non-streaming bodies, and registered session ids, while the genuine CLI on the same key and machine succeeded. The server's own message states the free tier only works from inside OpenCode. Copying the client's fingerprint would be misrepresentation, so Ada does not do it. The legitimate paths are the paid OpenRouter contributor route in the roster above, or running the request through the installed opencode client. The implementation reports the rejection without automatic retries or paid substitution.

The CLI route's post-event built-in check is diagnostic, not a permission gate. A `tool_use` event arrives after OpenCode has started the action. Use a direct Ada-controlled route for sensitive files or tasks. See [ADR 0003](../adr/0003-opencode-cli-is-an-experimental-model-route.md) for the trust boundary.

## Costs

Open **Costs** for today's and total recorded USD, request counts and a model breakdown. Chat, embeddings, checks and failed/interrupted calls can all contribute observed usage. Late accounting updates the existing request instead of creating another charge.

Unknown and pending charges are excluded from known totals and remain visible. A known zero is different from unknown. Subscription tokens are not converted into an invented dollar amount. Ada's ledger is not your provider's complete account statement.

Embedding configuration is separate. Meaning indexing can incur its own calls; it is not required for lexical search or basic note retention. Changing embedding configuration creates a new generation rather than mixing incompatible vectors.

## Failure handling

Malformed streaming frames, unfinished tool arguments, refusals, limits and post-HTTP-200 errors cannot become executable tool proposals. Conversation and task processing retry dropped connections and unusable output with separate recorded attempts and a capped delay. Another attempt can use more tokens or incur another charge. Authentication, quota and eligibility failures have distinct explanations and may need you to change the route. An interrupted call may have unknown usage even if no usable reply arrived.
