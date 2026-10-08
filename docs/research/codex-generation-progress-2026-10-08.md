# Generation and progress audit

The official Codex repository was cloned read-only under `artifacts/reference-codex` at commit `14c8b7771ab2b617a131f5d8e55e98d18e56ed09`. No reference code ran against the owner's account or local models.

## Findings from current code

Codex separates reasoning events, output text, output-item lifecycle and completion in its [response stream contract](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/codex-api/src/common.rs). Its [SSE reader](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/codex-api/src/sse/responses.rs) also distinguishes an idle stream timeout from completion and exits when its consumer closes. Ada previously showed all these states as thinking, and saved the entire model attempt for every visible text fragment.

Codex's [client reasoning builder](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/client.rs) resolves requested effort through model metadata. Its [history manager](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/context_manager/history.rs) estimates content tokens, truncates tool output and treats compaction as replacement of the model window. These mechanisms support a bounded request and explicit event contract rather than a single indefinite thinking indicator.

## GLM generation settings

Public OpenRouter metadata inspected on October 8 reports GLM 5.3 Flash reasoning as mandatory, with supported efforts `max`, `high`, `low` and default effort `max`. Relace advertises both reasoning and reasoning effort, with a maximum completion size of 131072 tokens. This makes an omitted effort a poor default for short conversational interpretation. The metadata is evidence of advertised support, not proof of latency or conformance for every future provider request.

OpenRouter's [reasoning documentation](https://github.com/OpenRouterTeam/docs/blob/main/guides/best-practices/reasoning-tokens.mdx) says reasoning normally consumes the same completion budget as visible output. It also documents model-level `supported_efforts`. Ada now exposes the model's supported effort levels when every selected provider advertises the required parameters. The owner's saved choice applies to conversations, tasks and memory reviews. Unknown metadata leaves reasoning at provider defaults. Unsupported explicit choices fail clearly rather than being silently ignored.

Normal cloud requests omit an Ada output ceiling. Codex's [ResponsesApiRequest](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/codex-api/src/common.rs#L279) similarly has no general output-token field. OpenCode sets a configured generation limit, which is a distinct policy rather than evidence that Codex does the same. Ada keeps explicit internal request settings available and preserves owner-configured local output limits. Automatic memory review optional context targets 32768 input tokens, preserving exact goals, native calls and retained evidence. Codex keeps the owner's selected route effort. Local temperatures and profiles remain unchanged.

## Implemented telemetry

Model attempts now expose waiting, reasoning, responding and tool-proposal phases. Native chat SSE events and Zen output items supply actual phase changes. Codex session notifications bridge into the same attempt stream without copying private reasoning into UI state. Phases advance monotonically, and callback queues retain at most the three transitions.

Attempt persistence coalesces stream updates to one per 250 milliseconds. Identity, usage, phase changes and terminal results publish immediately; finalization always saves all received text and usage. A real ModelService regression sends 1000 text fragments and checks that the final text is complete with fewer than 30 writes. Other tests cover cancellation, native reasoning continuation, output-limit serialization, capability gating and callback completion before or after progress.

These changes give the owner control over reasoning and make activity visible. They do not guarantee that a provider honors an effort setting or that a model always proposes valid tools. Schema validation and correction remain necessary.
