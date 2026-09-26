# Model calls and delegated execution

Status: implemented in part. Account eligibility and live compatibility remain route-specific validation gates. [ADR 0003](0003-opencode-cli-is-an-experimental-model-route.md) records the exception for the genuine OpenCode CLI.

Ada's direct model interface never executes tools itself. OpenRouter is the baseline connector with a verified free model as the initial default; Ada owns context, tool admission, task state, and memory. Embeddings use a separate affordable configured model/index generation. Model and provider fallbacks are explicit enabled policy, not silently discovered alternatives. Free-only routes cannot fall back to paid inference. The owner clarified that paid frontier-model tokens are not a sustainable default.

The owner wants cheap paid OpenRouter choices alongside that free default: GLM Flash, DeepSeek V4 Flash 0731, Ling 3.0 Flash VL, and MiMo-V2.6-Pro. Preserve that small roster and deliberate paid selection; affordability does not mean a free-only catalog. The runtime policy records the owner-confirmed exact identifiers and the picker requirements for sourced intelligence scores and pricing.

OpenCode Zen direct access is early implementation work. Sophia's Responses integration and Zen's official endpoint documentation establish that it need not run the OpenCode harness. Treating all OpenCode access as delegated execution was too broad; this revises that initial proposal before implementation.

Codex subscription access is also early implementation work, with GPT-6-Astra as the requested target where the account exposes it. App-server, Claude Agent SDK, and OpenCode server have their own agent behavior and use a distinct Work contract until evidence establishes Ada-controlled behavior. Codex dynamic tools and minimal built-ins deserve testing; their existence does not prove a raw subscription model API or complete mediation. This preserves Ada's own-harness decision while making affordable access a priority. Claude/OpenCode agent-server interoperability remains optional.

Direct OpenAI/Anthropic adapters may be added for account access or capabilities. Subscription eligibility is not inferred from a catalog entry or copied OAuth token. The [updated provider research](https://github.com/zF4ke/ada/blob/2b5bd7ea747840a8129cc961cdc922cd7f3173e1/docs/research/provider-selection.md) documents supported routes and current qualifications; an unconfigured or unverified route remains unavailable rather than being advertised as working.
