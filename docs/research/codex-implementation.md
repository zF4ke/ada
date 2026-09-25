# Codex subscription integration

Ada has a supported app-server client, account/model discovery, and a controlled-session adapter. This is not yet an enabled model-picker route or a replacement for Ada's task coordinator. #22 remains open.

The client launches the installed Codex CLI over stdio, identifies itself as Ada, initializes the protocol, correlates requests, rejects unsolicited unsupported requests, and distinguishes timeout/disconnection from a successful result. It never reads an authentication file or exports an OAuth token. Discovery requires a managed ChatGPT account and preserves the exact `gpt-6-astra` identifier. An API-key account does not trigger an API fallback.

`CodexSession` implements thread start/resume, turn start, observation, steering, interruption, and persisted-thread inspection. Dynamic tools are validated against Ada's supplied schemas and associated with the current thread/turn. Repeated call identities share their result; changed arguments under an existing identity fail. The application must still persist tool effects before using this adapter for consequential production work.

Per-thread overrides disable shell execution, apps, plugins, hooks, memory, subagents, browser/computer tools and web search. Configured MCP server names are read through the supported configuration API and disabled for the thread. The client's own account settings are not edited. Threads request read-only execution with no approval prompts, no selected capability roots and no model-provider fallback. These settings and a benign probe do not prove that every built-in capability is absent.

## Live evidence, 25 September 2026

The installed client is `codex-cli 0.157.0`. Supported account discovery reported managed ChatGPT authentication, listed GPT-6-Astra, and reported ordinary subscription usage as allowed. No credentials or account email appear in the retained report.

The isolated fixture completed a GPT-6-Astra turn through one Ada dynamic-tool call and returned the exact synthetic marker. A second turn reached a pending dynamic tool; `turn/steer` was accepted and `turn/interrupt` ended it as interrupted. Reading the thread from a new app-server process retained both terminal states. The fixture directory remained empty. No built-in action item was observed in these turns, and no repository or owner source was included.

The final local report is `tmp/evaluations/codex-cad32c8b-d7cb-4616-894d-9a932c527dd6.json`. The completed turn reported 7,828 input and 35 output tokens through cumulative-counter differences. The interrupted turn did not report a new usable token total, so its usage remains unknown. Earlier probe reports incorrectly used the last inference's counters as turn totals; they are retained as superseded evidence. Subscription usage is not a measured dollar price and is never reported as a verified zero-dollar API call.

`npm run check:codex` performs discovery without inference. `npm run evaluate:codex -- --live` performs the synthetic subscription checks. Without `--live`, the evaluator performs no inference. Protocol fixtures cover concurrent response identity, late timeout results, unavailable authentication, inventory pagination, tool schema rejection, duplicate tool calls, foreign-turn calls, completion-before-response and disconnection.

## Remaining acceptance

Ada still needs durable parent-task delegation, operation/resource admission for every dynamic effect, quota and usage UI, interrupted-effect reconciliation, and production continuation ownership. Adversarial built-in-tool probes, context-compaction behavior and instruction composition also need assessment. The current interface exposes Codex's thread and turn lifecycle; that is not evidence of a raw subscription inference API. Unsupported control must stay visible rather than silently changing Ada's architecture or enabling paid API access.

Protocol and configuration references: [official app-server documentation](https://learn.chatgpt.com/docs/app-server), [configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference), and [configuration schema](https://learn.chatgpt.com/docs/config-schema.json). The installed CLI's generated experimental JSON schemas were also checked; a future CLI update requires renewed conformance checks.
