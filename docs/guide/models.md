# Models, costs and access

[Guide index](../README.md) | [Provider diagram](../architecture/system-map.md#models-and-tools)

Ada owns context and tool execution. A provider adapter transports requests and responses. Selecting a strong model does not transfer task ownership to that provider.

Reasoning is saved per model in the Models tab. Cloud routes show Provider default and the effort levels advertised by that model and every selected provider. Provider default sends no effort override. The selected level applies to conversations, tasks and automatic memory reviews. Codex keeps its subscription reasoning choices. Normal cloud requests have no additional Ada output ceiling; local models use the output setting you saved. Context projection and tool-result previews remain separate from output generation.

## A small explicit roster

The OpenRouter roster includes the chosen free default and the owner's affordable paid choices: GLM 5.3 Flash, DeepSeek V4 Flash 0731, DeepSeek V4.1 Flash, Ling 3.0 Flash VL, MiMo V2.6 Pro, MiMo V2.6 Flash and Muse Spark 1.3 Contributor. Exact IDs are in `packages/protocol/src/models.ts`. Availability and prices can change; the picker uses current metadata rather than this guide as a price list.

[DeepSeek V4.1 Flash](https://openrouter.ai/deepseek/deepseek-v4.1-flash) and [MiMo V2.6 Flash](https://openrouter.ai/xiaomi/mimo-v2.6-flash) have current OpenRouter endpoints advertising native tools and tool choice. Both are paid routes and require deliberate enabling. Catalog support does not establish live Ada qualification or account eligibility; prices come from the chosen endpoint's refreshed metadata.

The Codex subscription choices are GPT-6.1-Sol, GPT-6-Astra and GPT-6-Luna. Saved GPT-6-Sol routes migrate to 6.1-Sol, preserving an existing 6.1-Sol reasoning setting. Each choice keeps its own identity, discovered image capability and observed context capacity. An unavailable model stays unavailable even when another model on the account works.

The picker stores a reasoning level for each enabled Codex model. Astra and Sol offer Low through Ultra; Luna offers Low through Max. Medium is the default. Ada sends the selected level on each Codex turn. Cloud routes use their provider defaults unless you save a supported reasoning override. Ada does not automatically lower effort to improve latency.

Enable the models/providers you want, select the default and deliberately choose overrides where offered. Ada never enables a new route simply because another fails. There is no preset spend cap on owner-triggered work. Automatic memory review uses the selected route in bounded batches; external autonomous work is disabled.

The free default is OpenRouter's explicit `openrouter/free` router, shown as Free models. The unavailable Qwen 3.8 27B free selection migrates to it. OpenRouter chooses a compatible free model per request; Ada records the actual served identity when the response supplies it. This route has no fixed intelligence score or observed context capacity. Ada checks fresh zero-price metadata and sends zero-price ceilings without a paid fallback. A real Ada conversation completed at an observed $0 on 8 October; a completed memory-review batch on this free router remains unqualified. See the [free-route research](../research/openrouter-free-route-2026-10-08.md).

## Reading the picker

Settings contains all provider connections in one place, regardless of the selected model. OpenRouter and OpenCode/Zen accept API keys; Codex shows its sign-in requirement; Serper supplies web search. Local server settings are in the same tab. Saving a key does not enable a model route or change your selected model. Failed saves keep the entered key for retry, and stored secrets are never displayed.

Environment setup in Settings shows `OPENROUTER_API_KEY`, `OPENCODE_API_KEY` and `SERPER_API_KEY`. Saved keys take precedence over these environment values. Set variables on the PC running Ada's server and restart the server to pick them up. Codex needs a supported account signed in through its app or CLI on that PC. LM Studio needs a loaded model and a running loopback server. Opening Settings does not make an inference request.

Rows show maker/provider icons, name, intelligence evidence and prices. Paid prices use input/output amounts per million tokens. Free, local, subscription, stale and unknown states are distinct. Refresh model information deliberately with the refresh control. Opening the picker does not repeatedly refresh prices in the background.

An intelligence index is a reported benchmark for a particular model/revision, not Ada's own evaluation of that endpoint. Details retain source and qualifications. Missing comparable evidence remains unavailable; Ada does not invent a score to fill the row.

Opening metadata is not an inference test. **Test selected model** makes a deliberate call through the selected route. A paid selection can incur a charge. The free route checks metadata and service-side zero-price ceilings and disables separately billed options. Repricing or exhaustion cannot silently become paid fallback.

## Current route status

| Route | Implementation and evidence |
| --- | --- |
| OpenRouter | Direct Chat Completions, streaming tools, images, embeddings and accounting implemented. Live embedding, inference and delayed-accounting checks passed on tested routes. Some routes failed the strict memory response gate; see the [evaluation report](../research/2026-09-30-critical-memory-evaluation.md). |
| Codex | Supported app-server with exact Astra/Sol/Luna selection, ephemeral native proposals and discovered image capability. Ada registers its tools in an explicit `ada` namespace and executes admitted actions itself. Astra's conversation, task, compaction/control and image fixtures passed. Sol completed the genuine seven-call repair qualification and the retained memory-review cases. These are bounded checks, not a general reliability score. |
| OpenCode Zen | Direct Responses adapter with native continuation and separate credentials. Protocol fixtures pass; the route left the picker because the free tier only works from inside OpenCode itself and the paid route reports insufficient funds on the tested key. Saved Zen routes migrate to the CLI free route below. |
| opencode CLI (experimental) | Free Muse Spark through genuine OpenCode 1.18.33. A supported before-execution plugin permits only reads of the current prompt and images; Ada validates and executes offered tool proposals. Live private-read, webfetch and custom browser-tool attempts reached the hook and had no external effects. Normal text, Ada tool proposal, cancellation and partial-process failure checks passed. The client and its other plugins still have host authority. Requires the verified installed client, Zen key, and current data-use acceptance. |
| Local server | Direct OpenAI-compatible Chat Completions with native tool schemas, streamed proposals, schema checks and tool-result continuation. The endpoint runs on the Ada server PC. Qwen3.5-9B passed three synthetic tool/continuation trials and one bounded Ada file-copy/verification task in four model calls, taking 128.464 seconds. Repeated task success and model comparisons remain open. |
| Claude / other subscriptions | No completed production connector. The architecture permits more adapters; a subscription is not assumed to be API access. |

Codex requires a supported signed-in ChatGPT account with the requested model. Its own instruction composition remains part of the route; it is not described as raw API equivalence. An account listed by discovery may still fail inference. Sign in again when Ada reports authentication rejection, then retry. Ada does not export OAuth credentials into guessed private endpoints.

Codex reserves some built-in function names, including `exec_command`, in its default namespace. Ada uses Codex's supported namespace API to expose its familiar native tools directly as `ada.exec_command`, `ada.edit_file` and the other offered functions. Every callback must match Ada's namespace and active turn. Codex proposes actions; Ada retains admission, process ownership, file checks and the operation journal. The [repair qualification](../research/codex-repair-qualification-2026-10-09.md) records the rejected default-namespace baseline and the successful native execution after this correction.

Conversation progress distinguishes preparation, waiting, reasoning, response text, tool proposals and correction. When a provider supplies visible reasoning or summaries, the Thinking row can expand to show that supplied text. Encrypted or opaque reasoning fields are never displayed. A phase indicator is not evidence of a completed tool. Task progress separately shows actual dispatched tools, retained results and live owned commands.

The [official app-server documentation](https://learn.chatgpt.com/docs/app-server) describes model discovery and thread/turn requests. Account discovery supplies Ada's exact available identities; a public model list is not a substitute for checking the signed-in account.

Zen's published inventory and zero price do not establish third-party client eligibility. Live probing on 26 September 2026 proved the refusal is enforced server-side per client, not per request shape: identical 403s with Ada, Sophia and CLI-copied headers, keyed, keyless, streaming and non-streaming bodies, and registered session ids, while the genuine CLI on the same key and machine succeeded. The server's own message states the free tier only works from inside OpenCode. Copying the client's fingerprint would be misrepresentation, so Ada does not do it. The legitimate paths are the paid OpenRouter contributor route in the roster above, or running the request through the installed opencode client. The implementation reports the rejection without automatic retries or paid substitution.

OpenCode's supported `tool.execute.before` hook permits exact prompt/image reads and rejects other tools before execution. Ada also validates returned proposals. Temporary configuration and home directories exclude another agent's global instructions. A missing hook, unqualified client version or failed process rejects the reply. This controls tools in the verified client; the process is not an OS sandbox. [ADR 0003](../adr/0003-opencode-cli-is-an-experimental-model-route.md) records the checks and limits.

On Windows, prepare Ada's qualified client from the source checkout:

```powershell
npm run setup:opencode
```

This installs genuine `opencode-ai@1.18.33` under `%LOCALAPPDATA%/Ada/tools/opencode-1.18.33` and checks its version. Ada can use that managed binary without downgrading the owner's global OpenCode installation. On this desktop the managed binary passed all six requested live checks: normal response, private-read denial, proposed tool, continuation, cancellation and forced partial failure. Authenticate Zen in Ada and repeat the live boundary checks before treating another PC as qualified.

## Configure a local model

Start LM Studio's local server on the PC running Ada's server. Turn off **Just in Time Model Loading** in LM Studio's server settings, then manually load the model you want to keep resident. Ada never loads a model, including during tests or background review. In the model picker's Settings tab, find Local server and enter `http://127.0.0.1:1234/v1`. Ada discovers models when that tab opens; **Find models** refreshes the list. Choose the returned model or loaded alias, set an output limit below its loaded context, then save. Ada accepts HTTP loopback endpoints at `127.0.0.1` or `[::1]`; a remote desktop interface still connects to the model on its Ada server host. The route does not use OpenCode or require a provider API key.

Before every inference request, Ada reads fresh loaded-instance inventory and verifies disabled JIT for the matching server port. An unloaded, ambiguous or unverified model cannot receive an inference request. Generic compatible runtimes without this loading-policy evidence are currently refused. Missing or enabled JIT settings require manual setup; Ada never changes those settings. LM Studio documents that [inference can trigger JIT loading](https://lmstudio.ai/docs/developer/core/ttl-and-auto-evict) and that [the compatibility model list can include downloaded models](https://lmstudio.ai/docs/developer/openai-compat/models), so list membership alone cannot authorize inference.

The current policy check reads LM Studio's private local configuration file. It is a conservative compatibility guard, not an atomic lease on the running server: keep JIT disabled while using Ada, and do not change that policy during a request. A future LM Studio change may make the policy unverifiable, in which case Ada refuses inference. The native SDK's loaded-only handles were considered, but its [raw-tool schema](https://github.com/lmstudio-ai/lmstudio-js/blob/main/packages/lms-shared-types/src/llm/LLMToolUseSetting.ts) currently drops unsupported root fields; Ada keeps the complete native tool schemas on the existing transport.

Load the model in LM Studio before inference. When LM Studio reports the loaded context, Ada displays that value read-only and uses it for budgeting. Its advertised maximum is not the loaded window. Reload the model in LM Studio to change that window. Unloaded models and runtimes without loaded metadata retain the manual context field. Ada never reduces your maximum output setting automatically; lower it explicitly if a smaller loaded window cannot fit it.

Discovery supplies image capability for a new model and warns when a model reports no tool support. Your saved image opt-out remains unchanged. Sampling profiles and output limits also remain owner settings. Reported tool or image capability still needs live qualification. Ada retains reasoning for model continuation and keeps it separate from owner-facing progress. A cancelled or incomplete stream supplies no executable proposals, and changing the local endpoint or model invalidates its continuation.

On the inspected RTX 3060 Ti desktop, Qwen3.5-9B Q4_K_M with its vision projector loaded successfully, but total GPU use approached 8 GB. Qwen3.8-27B needs CPU offload at normal four-bit quantization. Flash-Next's low active parameter count does not make its full weights fit this PC. LM Studio's Staff Picks combine editorial selection and estimated memory fit; a suggestion is not an Ada task benchmark. See [local-model research](../research/local-model-tool-calling.md) for current release checks, quantization tradeoffs and the pinned uncensored comparison candidate.

The small synthetic native-tool probe fits an 8K context. In the earlier full-menu local qualification, the successful 64-tool request began with roughly 17,360 input tokens and used a 32K loaded context, 70% GPU offload, no MTP draft model and one parallel inference. It completed `read_file`, `write_file`, verification by `read_file` and `finish_task` in four model calls, taking 128.464 seconds. Earlier trials exposed schema/accounting defects and unclear `expectedHash` arguments. Repairs and clearer destination-hash guidance allowed the checked result. Current tasks load specialized tools progressively, so that historical request size is not the current initial menu. This is one bounded task success, not repeatability or a best-model comparison. Raising context can increase memory pressure. The Oct 9 checks used fake local servers and did not load or requalify this model.

On 2026-10-03, Gemma 4 E4B Q4 passed three synthetic native-tool trials but timed out on the matched full task after five calls and 180.145 seconds. It copied and verified the file, then used an invalid completion enum value; Ada rejected completion and cancelled the correction attempt at the budget. Qwen is the better next desktop experiment on that observed result. One full trial per model does not settle general intelligence or repeatability. See the research note for the matched settings and retained reports.

To repeat the synthetic check against a loaded model:

```powershell
npm run build
node dist/tests/test-local-model.cjs --model=ada-qwen35-9b --context=32768 --output=2048 --trials=3 --report=artifacts/local-model-qualification.json
```

The script checks native proposals, exact tool-result continuation and cancellation using synthetic data. It does not run host tools or complete an owner task. Keep the model ID and context consistent with the actual load.

Conversation interpretation budgets retained knowledge, history and tool previews against the selected context window. It preserves the current source and system instructions exactly, marks omitted records, and keeps exact references for later inspection. A local context rejection can trigger at most two smaller inference retries. LM Studio context errors reported inside a successful HTTP event stream are classified as `input_limit`, rather than a generic interruption. Loading a larger context is still necessary if the current source, instructions and tools alone cannot fit.

Response settings control answer variation and repetition. Runtime defaults uses the response settings already configured in LM Studio or another local runtime. Qwen 3.5 recommended sends the publisher's general thinking settings directly through the native chat endpoint, including its presence penalty. An unseen Model ID starts with Runtime defaults; a saved model restores its own choice. Saving it once retains it across Ada restarts. These settings do not disable thinking or replace native tools. See [Qwen's settings](https://huggingface.co/Qwen/Qwen3.5-9B) and [LM Studio's supported parameters](https://lmstudio.ai/docs/developer/openai-compat/chat-completions).

Context, output and image controls are directly visible. Use model selects a new model. Save changes appears when the active model's settings have edits; an unchanged active model needs neither action. Test model sits in the same row and uses the saved active configuration. Save edits before testing them. Editing fields never saves settings or runs inference automatically.

Local settings are saved independently for each exact server URL and model ID. Returning to a saved model restores its manual context fallback, maximum output, image setting and generation profile. The runtime's current loaded window takes precedence over that fallback. An unseen model starts with explicit defaults instead of inheriting another model's limits. Conversation projection and task compaction use the same active model limits and reserve output plus template overhead before allocating input. Cloud input planning reserves headroom independently of the provider's advertised maximum output; that reserve does not set an output ceiling. Oversized task receipts become inspectable previews; their full durable results remain available through paged task history. Context rejection permits at most two smaller projections without rerunning tools. Repeated unusable tool output permits three consecutive correction calls before an actionable failure; transient connection retries remain separate.

For an explicitly requested manual load, after turning off JIT in LM Studio:

```powershell
lms server start --port 1234
lms load qwen/qwen3.5-9b --identifier ada-qwen35-9b --gpu 0.7 --context-length 32768 --parallel 1 --no-speculative-draft-mtp -y
```

Ada already retains the Qwen 3.5 generation profile, 32K context and 2,048 output limit. These commands are manual setup, never a background or test action. The explicit LM Studio load stays resident until unloaded or the process exits. If launching from an Electron-based coding environment, clear inherited `ELECTRON_RUN_AS_NODE` before starting LM Studio.

## Costs

Open **Costs** for today's and total recorded USD, request counts and a model breakdown. Chat, embeddings, checks and failed/interrupted calls can all contribute observed usage. Late accounting updates the existing request instead of creating another charge.

Unknown and pending charges are excluded from known totals and remain visible. A known zero is different from unknown. Subscription tokens are not converted into an invented dollar amount. Ada's ledger is not your provider's complete account statement.

Local inference records zero provider billing. That excludes electricity and hardware costs. Missing local token counts stay unknown rather than being invented.

Embedding configuration is separate. Meaning indexing can incur its own calls; it is not required for lexical search or basic note retention. Changing embedding configuration creates a new generation rather than mixing incompatible vectors.

## Failure handling

OpenRouter requests use the native automatic tool-selection default. Some endpoints advertise tool support but reject the explicit `required` tool-choice value. Ada retains its required-tool intent in the saved request and enforces it in the conversation and task workflows; plain text cannot substitute for an admitted tool proposal. Missing proposals receive recorded correction attempts. Optional plugin and service-tier fields are omitted unless a feature needs them.

Provider failures distinguish unsupported capabilities, unavailable routes, context limits, authentication, credits and rate limits. Diagnostic classification reads a bounded error body and never exposes provider text or echoed inputs. Rate limits and temporary failures retain recorded retry guidance; Ada does not silently change your selected model or billing route. OpenRouter chooses among the compatible endpoints for an enabled model unless you explicitly restrict its providers. Unsupported reasoning choices fail validation instead of being silently dropped.

OpenRouter providers differ in the JSON Schema keywords accepted for tool generation. Ada omits `uniqueItems` from OpenRouter's provider-facing schemas because Liquid rejects that keyword. The original schemas still validate every returned proposal before admission, so duplicate items remain invalid. This translation does not change saved tool contracts or local-model schemas.

Malformed streaming frames, unfinished tool arguments, refusals, limits and post-HTTP-200 errors cannot become executable tool proposals. Conversation and task processing retain separate counters for transient connection failures and semantic corrections. Successful turns reset the relevant failure sequence, so a long task's old calls do not create a one-minute correction delay. Schema and required-tool corrections carry native failure feedback promptly; transport failures use backoff and provider retry guidance. Another attempt can use more tokens or incur another charge. Authentication, quota and eligibility failures have distinct explanations and may need you to change the route. An interrupted call may have unknown usage even if no usable reply arrived.
