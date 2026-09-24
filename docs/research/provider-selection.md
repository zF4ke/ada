# Model and subscription access

Research date: 2026-09-24. Resolves [Specify model and subscription access adapters](https://github.com/zF4ke/ada/issues/16). This is an implementation policy and documentation investigation, not an authenticated integration test. No credentials were read, no login was started, and no paid model request was made.

Revision note: the affordability correction below supersedes the initial model-selection policy. The owner requires a free OpenRouter default, prioritizes direct OpenCode Zen free access, and values Codex subscription access. Paid frontier API usage is not the assumed daily route. OpenCode Zen is a direct model gateway distinct from the OpenCode agent server; the initial investigation did not cover it adequately.

Latest owner clarification: retain the free OpenRouter default and enable the inexpensive paid OpenRouter choices described in the final clarification below. MiMo means MiMo-V2.6-Pro on OpenRouter, not a substituted free Zen Flash model.

## Decision

Implement an OpenRouter model adapter first, using its HTTP Chat Completions API. Ada owns context assembly, the tool loop, task identity, memory, scheduling, cancellation intent, and recovery. Keep direct OpenAI Responses and Anthropic Messages adapters as additional model paths when credentials or provider-specific capabilities justify them. Do not adopt an agent framework to obtain model access.

Codex app-server, Claude Agent SDK, and OpenCode server are a different kind of integration: delegated executors with their own agent behavior. They can support selected work without becoming Ada's runtime or pretending that their model-facing context is entirely Ada-controlled. They are optional adapters, not dependencies of Ada's normal reasoning loop.

This chooses the first implementable connector, not a paid account or default model for the owner. Offline protocol fixtures can be implemented immediately. A live route becomes available only after the owner connects an authorized account and enables a model. An unconfigured connector reports unavailable; it does not search the machine for reusable credentials.

## Why the distinction matters

| Route | Ownership inside one invocation | Ada's role |
| --- | --- | --- |
| Direct model API, including OpenRouter | Ada sends context and schemas; a model produces output and tool requests | Validate and admit tools, execute them, retain results, construct the next call |
| Delegated executor | External agent manages its own context, loop, and some or all tools | Give a bounded assignment, control resources and exposed tools, observe results, reconcile effects |

The existing model `invoke` contract should remain a model-call contract. Add a separate executor contract rather than allowing an adapter to silently run an unbounded internal task behind it. Delegation is a Work operation with explicit resource ownership. Ada remains authoritative for the parent task and knowledge. Imported executor discoveries are evidence to interpret, not direct database writes.

## Verified access routes

### OpenRouter

The documented direct endpoint is `POST https://openrouter.ai/api/v1/chat/completions`, authenticated with an API key. A model slug selects a model; `/api/v1/models` exposes the catalog. The optional agent package owns loops and tool execution, so it is outside this choice. Use the HTTP interface with a standards-compliant SSE parser rather than add an agent runtime. [Quickstart](https://openrouter.ai/docs/quickstart)

Client tools follow a request/result cycle that the calling application executes. Ada will use client tools, leaving provider-executed tools and plugins disabled until represented as explicit supported operations. Receiving a function request is not permission to execute it. [Tool calling](https://openrouter.ai/docs/guides/features/tool-calling)

Provider routing and model fallback are separate decisions. OpenRouter supports `provider.only`, `order`, `allow_fallbacks`, and `require_parameters`. Without the last option, unsupported parameters can be ignored. The initial Ada policy uses one enabled model per attempt, `require_parameters: true`, and explicit provider routing configuration. Set `allow_fallbacks: false` for reproducible integration cases; constrain `only` if a hosting provider matters. A preference order alone is not an exclusive allowlist. [Provider routing](https://openrouter.ai/docs/guides/routing/provider-selection)

Streaming uses SSE, including comment frames and errors after HTTP 200. The final usage frame can repeat the terminal finish reason, so it must not complete the attempt twice. Aborting a streaming connection stops upstream generation and billing only for supported providers; non-streaming and unsupported routes can keep running. Save the generation ID and preserve incomplete output when transport ends unexpectedly. [Streaming](https://openrouter.ai/docs/api_reference/streaming)

Usage is automatically included in responses. It includes token counts, applicable cache/reasoning counts, and cost; old include-usage flags are deprecated. Generation metadata can be fetched later through the generation endpoint. Ada will distinguish an observed charge from an estimate and from missing accounting. A lost final frame must not become zero cost. [Usage accounting](https://openrouter.ai/docs/cookbook/administration/usage-accounting)

Model metadata describes context length, pricing, architecture, and supported parameters. Treat it as discovered capability information with a timestamp, then verify the enabled model/provider combinations through integration cases. The existence of a catalog entry is not proof that the owner's account can run it. [Models](https://openrouter.ai/docs/guides/overview/models)

### Embeddings and vision

Implement a separate embedding operation on the same OpenRouter connector. `POST /api/v1/embeddings` takes `model` and `input`; its schema also exposes dimensions, encoding format, input type, and provider preferences. Query/document input types and reduced dimensions must match the chosen model's supported semantics. They are not universally interchangeable switches. [Embedding request](https://openrouter.ai/docs/api/api-reference/embeddings/submit-an-embedding-request), [embedding guide](https://openrouter.ai/docs/api_reference/embeddings)

Ada's design is one explicitly configured embedding model per index generation. Snapshot the connector, model, dimensions, input transformation, query/document mode, and distance/normalization configuration. Validate returned dimensions, finite numbers, and input-to-result indices. Never mix vectors from incompatible generations or silently change the embedding model when the conversational default changes. This is a memory dependency, not another reasoning role in the model picker. No paid embedding model is selected by this report. If it is unconfigured or unavailable, indexing remains pending and lexical/source retrieval reports limited coverage; it must not claim full semantic retrieval. A future local embedding adapter can satisfy the same contract after evaluation.

Vision calls can send image URLs or base64 image content to a supporting model through Chat Completions. [Image inputs](https://openrouter.ai/docs/guides/overview/multimodal/image-understanding)

For Ada's own browser/computer tools, preserve the screenshot asset, capture time, and target identity, then attach the image to the admitted model request. Ada's tools execute browser actions after ordinary admission checks. Hosted browser, search, computer-use, and automatic tool execution remain disabled until explicitly supported as operations. If the selected model lacks vision, use only an enabled compatible route under the owner's policy or report the missing capability. A text description can be useful derived evidence but is not silently equivalent to seeing the original image.

### Direct OpenAI and Anthropic

OpenAI function calling supports an Ada-owned tool loop through Responses items and `function_call_output`, linked by call ID. Preserve native response items required for continuation, including provider-specific reasoning-related data where required, rather than flattening every response into text. [OpenAI function calling](https://developers.openai.com/api/docs/guides/function-calling)

Anthropic client tools return `tool_use` blocks and accept `tool_result` blocks linked to the requested tool. Ada executes the tool. Keep those blocks and their ordering in the native adapter continuation. This API route is distinct from the Claude Agent SDK. [Anthropic tool use](https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview)

These adapters are warranted when the owner has direct API access or a required feature cannot be represented reliably through OpenRouter. They should implement the same Ada model contract with native codecs, not route everything through a lossy Chat Completions conversion. Exact SDK versions, request options, usage semantics, and cancellation support must be pinned and fixture-tested when each adapter is implemented. Neither route is established here as a way to spend a chat subscription.

### Codex app-server

Official app-server documentation exposes JSON-RPC over stdio, initialization, threads, turn start/steer/interrupt, resume, item streaming, token usage, and account/rate-limit methods. It supports managed ChatGPT login and API-key login. Dynamic client tools are experimental; schema generation can follow the installed binary. These are Codex integrations, not a raw-model API entitlement. [Codex app-server](https://learn.chatgpt.com/docs/app-server)

The installed binary is `codex-cli 0.156.1`. Read-only `codex app-server --help` confirmed stdio and schema-generation commands and labeled the server experimental. This check did not launch it or validate any account. The surrounding project contains no implemented model adapter to inspect.

Choose stdio for an optional local Codex executor. Pin its binary/protocol version, retain thread and turn IDs, and record requested versus reported model. Use managed authentication instead of extracting tokens. Treat interruption as a requested transition until terminal evidence arrives. Tool mediation and prevention of unmanaged effects need Windows integration tests before claiming Ada's full admission guarantees apply to a delegated run.

### Claude Agent SDK

The SDK runs the Claude Code binary with its own loop, context management, built-in tools, sessions, and hooks. The overview recommends API-key authentication for third-party products and restricts offering claude.ai login or rate limits without approval. [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)

There is an important qualification to the earlier harness research. Anthropic's current help article explicitly says its announced June 15 change is paused: Agent SDK, `claude -p`, and third-party app use still draw from subscription limits. The older credit scheme remains lower on that page as historical content, not the active policy. This supports investigating an owner's existing personal SDK access, but does not resolve the separate product-login restriction or grant arbitrary Anthropic API use. Record the authentication mode and current eligibility before enabling that route. Do not implement an Ada OAuth-token extraction path. [Current subscription notice](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)

Streaming input supports queued messages, images, and interruption. Session APIs support resume and fork; that is conversation continuity, not proof that interrupted external effects are safe to repeat. [Streaming input](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode), [sessions](https://code.claude.com/docs/en/agent-sdk/sessions)

Cost accounting needs an adapter-specific implementation. Results can contain cumulative cost restored from resumed sessions; top-level `usage` excludes subagents, while cost/model totals include them. Repeated assistant message IDs can repeat usage. Crash results may contain zeroed totals. Ada must deduplicate and retain previously observed accounting rather than sum every result or overwrite it with zero. The reported estimate is not necessarily a separate subscription charge. [Cost and usage](https://code.claude.com/docs/en/agent-sdk/cost-tracking)

Use the SDK only as an explicitly selected executor. API-key mode is the implementation baseline. Personal subscription mode stays conditional on supported login and account eligibility, not a promised adapter capability.

### OpenCode

OpenCode documents a local HTTP server, OpenAPI, event streams, and server authentication. Its SDK exposes sessions, messages, abort, and provider/model selection. These are agent-session operations. [Server](https://opencode.ai/docs/server/), [SDK](https://opencode.ai/docs/sdk/)

Its provider catalog describes connections, but cannot establish another provider's entitlement rules. Keep OpenCode as an optional executor for explicit interoperability needs. Do not put it between Ada and OpenRouter solely to obtain model access, or infer that every subscription in its UI is portable into Ada's direct model adapter. [Providers](https://opencode.ai/docs/providers/)

## Concrete Ada contract

The following is Ada's design choice, not a vendor guarantee.

An enabled model entry contains an Ada ID, connector ID, provider model identifier, credential reference, advertised capabilities, verified capability cases, provider options, and accounting mode. Keep one default, an optional task override, and a small editable helper/capability policy. New catalog entries do not enable themselves.

Each admitted attempt snapshots the resolved model, connector version, account reference, routing policy, task revision, activation, tool-schema version, and request fingerprint. Secrets never enter knowledge records or renderer state. Record actual model/provider identifiers if the service reports them. An alias can move; retain both the configured alias and observed result rather than claiming reproducibility that the provider does not offer.

The model contract is:

```ts
interface ModelAdapter {
  describe(model: EnabledModel): CapabilityReport;
  invoke(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelObservation>;
  reconcileUsage(reference: ProviderRequestReference): Promise<UsageObservation>;
}
```

These are conceptual TypeScript types to implement, not an SDK import. Observations include request acceptance, text/content deltas, complete tool proposals, usage, and a terminal outcome. The terminal outcome distinguishes completion, output-limit truncation, refusal, failure, and cancellation observation. A disconnected stream is not normal completion. Preserve provider-native continuation separately from portable content.

Buffer tool arguments by native call identity. Execute only after the adapter has received the protocol's complete call and the schema validates. The Work coordinator then rechecks stop intent, corrections, resources, and task revision. Multiple proposals do not imply parallel execution is safe. A model adapter cannot execute tools itself.

Before a provider switch, rebuild context from Ada's canonical sources and finished tool results. Reject or explicitly transform unsupported images, tool blocks, or continuation data. Never replay opaque provider state into a different provider. A task override changes future attempts; it cannot change the identity of an already dispatched call.

An executor has a separate start/observe/steer/interrupt/reconcile contract and owns a child task assignment. Its capabilities declare which tools Ada can mediate and which effects require exclusive resource ownership. If per-action mediation cannot be guaranteed, isolate its workspace and prohibit direct canonical-state mutation. Do not advertise delegated execution as having the same observation or correction boundary as a direct call.

## Failure and cost policy

- Cancellation first commits Ada's stop intent. Abort the transport or interrupt the executor, then retain final observations without scheduling more work for a stopped task. Local abort alone does not prove no upstream charge or no tool effect.
- Disable invisible SDK retries where possible. Classify authentication, credit exhaustion, unsupported capability, transient transport, and unknown-after-send separately. A retry is another accounted attempt. A model call with hosted effects needs reconciliation before retry.
- Fallback uses only enabled routes and creates a new attempt. Recheck inputs and tool compatibility; never enable an alternative account or buy credits automatically. If the provider itself reroutes, record that observation and apply the configured acceptance policy before executing returned tools.
- Maintain usage per provider request or executor accounting scope. Store units, currency when supplied, whether values are cumulative or incremental, estimate versus observed charge, and completeness. Subscription quota consumption is not a fabricated per-call invoice.
- Keep triggered work without an artificial task-spend cap, as requested. Finite API output limits and provider account limits still exist. A length finish reason means the call was truncated; continuation is an explicit next step, not success. Expose cost and avoid accidental retry loops without downgrading quality silently.

## Verification required during implementation

Use synthetic recorded HTTP/protocol fixtures first. Split UTF-8 and SSE frames at every boundary; include comments, malformed JSON, errors after HTTP 200, repeated finish/usage frames, partial tool arguments, simultaneous calls, absent usage, and disconnects. Assert that no malformed or incomplete call executes and every admitted attempt reaches an observed or explicitly unknown state.

Use fake tools to race stop, correction, cancellation, executor exit, and late results. Verify resource release and descendant cleanup on Windows. Resume must preserve stopped intent and avoid duplicated effects. For usage, test cumulative executor totals, resumed sessions, repeated message IDs, and zeroed crash reports.

After an account is explicitly connected, test the enabled routes with a small known task, an image, a tool round trip, and an interruption. Compare observed capabilities, latency, usage, and continuation against the contract. These tests are still outstanding; this research supplies no performance or model-quality ranking.

## Relationship to earlier research

The [earlier harness investigation](https://github.com/zF4ke/ada/blob/62ce2db9b0a300681c0e97ac6d9ad15847521d60/docs/research/harness-foundations.md) remains historical evidence. Its runtime-reuse recommendation was superseded by the owner's own-harness decision. This report adds concrete model/executor boundaries and the current Claude subscription qualification. It does not reopen the decision to build Ada's runtime or require provider selection from the owner before offline implementation can proceed.

## Affordability correction and connector priorities

The owner clarified that affordability is fundamental. Configure a free OpenRouter model as the default. Prioritize a direct Zen connector alongside it and a supported Codex subscription integration. Keep paid API models available only when explicitly enabled; no hidden paid fallback. This does not impose a task token cap or justify weakening memory and execution design.

### Concrete free OpenRouter default

Select `qwen/qwen3.8-27b:free` as the initial configured candidate, subject to the live tool/image smoke test when the owner's account is connected. This recommendation rests on its advertised tools and visual inputs and the verified zero-price endpoint, not a claim that it wins a quality benchmark. The default can change after behavioral evaluation while the requirement to remain free persists.

Public catalog checks on 2026-09-24 produced this small shortlist:

| Model ID | Inputs | Context | Listed tools | Input/output price |
| --- | --- | --- | --- | --- |
| `qwen/qwen3.8-27b:free` | Text, image, video | 262,144 | Yes | Zero |
| `google/gemma-4-31b-it:free` | Text, image, video | 262,144 | Yes | Zero |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | Text | 1,000,000 | Yes | Zero |

These are catalog capabilities, not successful inference tests. [OpenRouter catalog](https://openrouter.ai/api/v1/models)

The Qwen endpoint lists ModelRun, tag `modelrun/fp4`, with prompt and completion prices both `0`, plus `tools`, `tool_choice`, and structured output support. Its advertised `tool_choice: none` is unsupported, so omit tools when none are intended instead of assuming every choice mode works. [Qwen endpoints](https://openrouter.ai/api/v1/models/qwen/qwen3.8-27b:free/endpoints)

Gemma lists Google AI Studio with zero prompt/completion pricing and tools; Nemotron lists Nvidia with zero prompt/completion pricing and tools. [Gemma endpoints](https://openrouter.ai/api/v1/models/google/gemma-4-31b-it:free/endpoints), [Nemotron endpoints](https://openrouter.ai/api/v1/models/nvidia/nemotron-3-ultra-550b-a55b:free/endpoints)

Ada should check provider endpoint prices before admission and retain that snapshot. The free policy excludes paid variants, extra paid plugins, and paid fallback, even if their names resemble the selected model. Unknown pricing is not zero pricing. Free routing must remain within compatible enabled free endpoints. If none is available, retain the task and report availability or wait according to retry policy. Do not silently replace it with paid inference. Catalog checks have no account-specific access guarantee.

OpenRouter documents free-model request quotas and account-specific remaining counters on `GET /api/v1/key`. Rate limits can originate at OpenRouter or the hosting provider. Ada should use the actual reported quota and retry information rather than bake a remembered daily limit into its scheduler. No authenticated quota check was performed. [Limits](https://openrouter.ai/docs/api_reference/limits)

### Named model clarification

The current catalogs show GLM **5.3** Flash, not the requested GLM **6.3** Flash. Do not silently substitute the name. The OpenRouter snapshot lists `z-ai/glm-5.3-flash` at $0.15/$0.50 per million input/output tokens, `deepseek/deepseek-v4-flash` at approximately $0.088606/$0.177212, `deepseek/deepseek-v4-pro` at $0.9396/$1.8792, and `xiaomi/mimo-v2.6-pro` at $0.435/$0.87. All list tools. GLM and MiMo list image input; those two DeepSeek variants list text input. These particular IDs are paid, not free defaults. Prices and routes can change. [Catalog snapshot source](https://openrouter.ai/api/v1/models)

### Sophia establishes the direct Zen route

Read-only inspection used Sophia commit `c9678fa5a302bf52fae2e04fc8d6b66f5438dde0`, specifically `src/ai/ResponsesAdapter.ts`, `src/ai/ModelGateway.ts`, `src/app/modelProfiles.ts`, and `website/src/content/docs/setup/models.md`. No `.env`, saved settings, auth storage, runtime logs, or account data were read.

Sophia selects `muse-spark-1.3-contributor-free` at `https://opencode.ai/zen/v1` with explicit `api: "responses"`. Its adapter calls `client.responses.create`, translates tools to flat function definitions, and uses `function_call`/`function_call_output` items with matching call IDs. Text and images map to Responses content. The source records a Chat Completions failure for that route; this research did not reproduce it. Choosing the correct endpoint is the observed fix, not bypassing authentication.

Sophia uses a configured `OPENCODE_API_KEY`, disables SDK retries, and sends `x-opencode-session` tied to its task plus honest `x-opencode-client` and `User-Agent` identity. Ada should use its own identity and session metadata. These headers are observed Sophia behavior, not established here as universally required API fields. Ada should retain native provider continuation and complete streaming/error semantics rather than copy Sophia's normalization wholesale.

Official Zen docs independently list Muse Spark 1.3 Contributor Free at `/zen/v1/responses`, MiMo-V2.6-Flash Free at `/zen/v1/chat/completions`, and free prices for both. MiMo Flash Free is distinct from MiMo Pro. The public models endpoint also includes `deepseek-v4-flash-free`, although the pricing table does not establish that entry's current terms. Muse Contributor permits training on prompts/completions; several other free offers are temporary or have data-use conditions. Do not treat free pricing as a uniform privacy policy. [Zen endpoints, pricing, and privacy](https://opencode.ai/docs/zen/), [Zen public catalog](https://opencode.ai/zen/v1/models)

Implement Zen as a first-class direct model adapter with explicit protocol per model and the same Ada-owned tool loop. Prioritize the Sophia Muse route for verification. Free-model availability and privacy acceptance are per route; no paid Zen fallback or automatic credit reload belongs in the default policy. Zen is a high-priority alternative, while OpenRouter remains the requested default.

### Codex subscription is a priority integration, with an honest boundary

Official documentation lists `gpt-6-astra` for Codex and says model availability depends on sign-in, rollout, client, and account. The owner's requested subscription route therefore deserves implementation attention rather than being dismissed as a distant extra. This research did not check the account's available models or quota. [Codex models](https://learn.chatgpt.com/docs/models)

The installed CLI generated experimental TypeScript protocol bindings without launching inference. `ThreadStartParams` includes model, configuration, base/developer instructions, sandbox or permission profile, ephemeral/history options, environments, capability roots, and dynamic tools. This confirms configurable Codex integration, not a raw subscription model endpoint. Dynamic tools do not by themselves mean that built-in tools disappear or context management becomes Ada's own.

The official sample configuration exposes `features.shell_tool`, `features.unified_exec`, apps/hooks and agent controls, plus disabled web-search mode. Those provide concrete controls to investigate. Setting a few flags is not proof that every built-in effect is removed. [Sample configuration](https://learn.chatgpt.com/docs/config-file/config-sample)

Implement an isolated app-server integration with managed ChatGPT login, model availability checks, pinned protocol, selected Ada dynamic tools, and minimal built-ins. Before treating it as an Ada-controlled executor, verify the resulting effective tool set and attempt adversarial shell/file/network calls in a temporary Windows workspace. Test that every allowed effect is mediated, stop/correction races work, and imported ambient instructions or plugins cannot alter the intended boundary. A configuration that cannot establish these properties remains an explicitly delegated executor with isolation, not a transparent model adapter.

No official source inspected here documents arbitrary raw Responses inference billed to a ChatGPT subscription outside the supported Codex integration. Do not extract bearer tokens or depend on private backend endpoints. App-server can still provide substantial value as a constrained reasoning/execution integration; its retained internal agent behavior must remain explicit. The initial word "optional" describes replaceability, not low priority or permission to omit the owner's preferred affordable access.

### Final clarification of the enabled OpenRouter choices

The owner clarified: "I meant the MiMo for the openrouter model choices (i told you to use the same paid cheap ones i had on sophia)". Keep the free OpenRouter default and these owner-authorized inexpensive paid choices:

- `z-ai/glm-5.3-flash`. Sophia's checked-in `resources/models/model-profiles.json`, inspected by the coordinating agent, confirms GLM 5.3 Flash. The earlier 6.3 wording does not establish a different available model.
- `deepseek/deepseek-v4-flash` as the initial inexpensive DeepSeek V4 candidate. The checked-in Sophia profiles contain no DeepSeek entry, so the owner's previously used exact variant is unverified. Do not claim this candidate was recovered from Sophia configuration.
- `xiaomi/mimo-v2.6-pro`. This is the intended MiMo choice on OpenRouter. Do not replace it with MiMo Flash Free on Zen.

These are enabled options, not a larger list of disabled alternatives. Paid options remain selectable through the owner's model policy and task overrides. Keeping a free default does not prohibit their deliberate use. Conversely, enabling them does not authorize automatic free-to-paid fallback unless that fallback is explicitly configured. The earlier free shortlist supplies fallback evaluation evidence; it is not an instruction to expand the enabled roster. Zen's separate Muse route and Codex subscription integration retain their previously established priorities.
