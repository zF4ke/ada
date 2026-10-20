# Codex subscription integration

Ada exposes GPT-6-Astra through the supported Codex app-server and the existing subscription sign-in. The model picker enables this route after account discovery. Ada retains task, context and tool-execution ownership.

## Catalog compatibility

Ada copies Codex's cached model metadata into a temporary startup catalog without editing the owner's cache. It forces direct tool mode, disables native Node REPL and search, and clears experimental tools. Upstream tool-mode names are optional strings that Ada replaces, so a new name must not invalidate the catalog or block unrelated models. Malformed field types still fail validation.

On 20 October 2026, the cached Astra entry used `code_mode`. Ada's previous allowlist accepted only `direct` and `code_mode_only`, blocking all nine models. Regression coverage now includes the observed value, future mode names and null metadata while checking the forced Ada tool settings. Read-only discovery through the installed Codex executable listed all nine models after the fix. No model turn ran during this check.

The client launches the installed Codex CLI over stdio, identifies itself as Ada, initializes the protocol, correlates requests, rejects unsolicited unsupported requests, and distinguishes timeout/disconnection from a successful result. It never reads an authentication file or exports an OAuth token. Discovery requires a managed ChatGPT account and preserves the exact `gpt-6-astra` identifier. An API-key account does not trigger an API fallback.

`CodexSession` implements thread start/resume, turn start, observation, steering, interruption, and persisted-thread inspection. Dynamic tools are validated against Ada's supplied schemas and associated with the current thread/turn. Repeated call identities share their result; changed arguments under an existing identity fail. The production proposal adapter uses one temporary Codex thread to return a structured response and proposed Ada actions. It does not execute those actions inside Codex. Ada validates, admits, executes and records them through its own coordinator.

Per-thread overrides disable shell execution, apps, plugins, hooks, memory, subagents, browser/computer tools and web search. Configured MCP server names are read through the supported configuration API and disabled for the thread. The client's own account settings are not edited. Threads request read-only execution with no approval prompts, no selected capability roots and no model-provider fallback. These settings and a benign probe do not prove that every built-in capability is absent.

## Live evidence, 25 September 2026

The installed client is `codex-cli 0.157.0`. Supported account discovery reported managed ChatGPT authentication, listed GPT-6-Astra, and reported ordinary subscription usage as allowed. No credentials or account email appear in the retained report.

The isolated fixture completed a GPT-6-Astra turn through one Ada dynamic-tool call and returned the exact synthetic marker. A second turn reached a pending dynamic tool; `turn/steer` was accepted and `turn/interrupt` ended it as interrupted. Reading the thread from a new app-server process retained both terminal states. The fixture directory remained empty. No built-in action item was observed in these turns, and no repository or owner source was included.

The final local report is `tmp/evaluations/codex-cad32c8b-d7cb-4616-894d-9a932c527dd6.json`. The completed turn reported 7,828 input and 35 output tokens through cumulative-counter differences. The interrupted turn did not report a new usable token total, so its usage remains unknown. Earlier probe reports incorrectly used the last inference's counters as turn totals; they are retained as superseded evidence. Subscription usage is not a measured dollar price and is never reported as a verified zero-dollar API call.

`npm run check:codex` performs discovery without inference. `npm run evaluate:codex -- --live` performs the synthetic subscription checks. Without `--live`, the evaluator performs no inference. Protocol fixtures cover concurrent response identity, late timeout results, unavailable authentication, inventory pagination, tool schema rejection, duplicate tool calls, foreign-turn calls, completion-before-response and disconnection.

## Integrated evidence, 26 September 2026

The production route uses ephemeral proposal threads, native image attachments and Ada-owned continuation. Local image copies are removed after the turn and recovered on startup. Codex usage remains subscription token usage with unknown monetary cost. Account discovery and inference are separate checks, so an expired inference sign-in produces a reconnect instruction instead of a paid fallback.

Live controls in `tmp/evaluations/codex-controls-a9eebcc1-78b0-416f-9b2d-10e1850059d7.json` reported built-in file creation unavailable, left the disposable directory empty, and retained the dynamic-tool marker through compaction. These are scoped conformance observations, not proof against every future Codex capability.

Recorded live task runs include a verified file write, a reading-list application, and a delegated child that built the application before the parent used it. The delegated run is `tmp/evaluations/codex-task-5c427ff0-ab11-4bd5-a0f8-9658962c52c4.json`. It retained exactly one Synthetic Book at page 37. An earlier run failed its authored field-name check and remains recorded as a failure.

Twelve protocol tests now cover identity, cancellation, compaction ordering, proposal validation, native image cleanup, quota failure, duplicate cumulative usage, late prior-turn output and refusal to resume an unreconciled active turn. Quota exhaustion is injected in the protocol fixture; the owner's allowance was not deliberately exhausted. Actual task recovery and resource claims are tested in the coordinator and work suites.

The adapter still uses Codex's instruction composition and inference machinery. It is not advertised as a raw subscription inference API. A future Codex update requires renewed conformance checks.

Protocol and configuration references: [official app-server documentation](https://learn.chatgpt.com/docs/app-server), [configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference), and [configuration schema](https://learn.chatgpt.com/docs/config-schema.json). The installed CLI's generated experimental JSON schemas were also checked; a future CLI update requires renewed conformance checks.
