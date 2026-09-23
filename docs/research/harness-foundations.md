# Harness foundations for Ada

Research for [Research viable harness foundations and model-access constraints](https://github.com/zF4ke/ada/issues/2), part of [Ada: find a defensible architecture and staged development plan](https://github.com/zF4ke/ada/issues/1). Observed 2026-09-23. This is a shortlist and experiment proposal, not an architecture decision.

## Finding

Evaluate pi and OpenCode first as reusable local runtimes. Keep Codex app-server and Claude Agent SDK as candidates for delegated execution through official integration interfaces. Use LangGraph as the comparison for owning more of the execution model. These five represent different integration commitments, not a quality ranking.

No evidence gathered here establishes a complete solution for Ada's connected knowledge, correction propagation, self-improvement, cross-device recovery, or preferred interaction style. A coding agent's saved conversation is insufficient evidence of those capabilities.

## Evidence boundaries

I read current first-party documentation and inspected pi's subagent example source. I did not install or execute these runtimes, make model calls, test credentials, measure performance, or exercise recovery. Capability statements below are documentation claims unless marked source inspection. Recommendations and adaptation estimates are engineering judgments.

Pi source inspection is pinned to [7fd564cbb78f35f3de14d5382fea692b87ec4026](https://github.com/earendil-works/pi/tree/7fd564cbb78f35f3de14d5382fea692b87ec4026). The old badlogic/pi-mono paths currently expose documentation pointing to earendil-works/pi. Other sources are rolling documentation observed on the date above, not a verified installed release. Pin package versions and record authentication mode in any follow-up experiment.

## Comparison

| Candidate | What Ada would reuse | Context and lifecycle | Main adaptation uncertainty |
| --- | --- | --- | --- |
| pi SDK | In-process agent session, model adapters, tools and extension runtime | Replaceable resource loading and session management; prompt/context hooks; abort and steering | Ada must establish durable child-task orchestration beyond the example |
| OpenCode server and SDK | Existing local service, clients, agent configuration and provider integration | Session APIs, events, abort, context-only messages, configurable compaction | Determine whether its project/session assumptions fit personal knowledge and custom chat |
| Codex app-server | Local Codex runtime behind an official protocol | Threads, turns, events, interruption, history injection, model selection and client tools | Whether needed context control and provider portability fit the supported interface |
| Claude Agent SDK | Claude Code execution through Python or TypeScript | Sessions, streaming input, hooks, custom tools and subagents | Provider-specific execution and whether opaque runtime internals meet the owner's understanding requirement |
| LangGraph | Lower-level orchestration and persistence | Application-defined state, graph execution, checkpoints and stores | Ada owns more tool execution, context policy, user experience and recovery integration |

The sections below cite the evidence for each row. None of the comparisons assumes unattended execution is autonomous work. A task remains triggered work when its owner initiated it.

### pi

The [SDK documentation](https://github.com/earendil-works/pi/blob/7fd564cbb78f35f3de14d5382fea692b87ec4026/packages/coding-agent/docs/sdk.md) describes an embeddable TypeScript runtime, persistent session trees, replaceable model/resource/tool services, event streaming, steering, follow-up and abort. Crucially, SessionManager owns finalized context; assigning the agent's message array does not replace persisted history. That distinction matters when Ada reconstructs context from knowledge.

The [extension contract](https://github.com/earendil-works/pi/blob/7fd564cbb78f35f3de14d5382fea692b87ec4026/packages/coding-agent/docs/extensions.md) exposes prompt replacement, context transformations, tool interception, dynamic active tools and provider registration. It separates session entries from external cross-session storage. An intermediate context-assembly model is therefore a plausible extension experiment, not a demonstrated memory solution.

The brief's concern about missing subagents needs qualification. The repository supplies a [subagent extension example](https://github.com/earendil-works/pi/blob/7fd564cbb78f35f3de14d5382fea692b87ec4026/packages/coding-agent/examples/extensions/subagent/README.md) with isolated processes, parallel and chained work, usage reporting and cancellation. Source inspection of [index.ts](https://github.com/earendil-works/pi/blob/7fd564cbb78f35f3de14d5382fea692b87ec4026/packages/coding-agent/examples/extensions/subagent/index.ts) confirmed subprocess spawning, four concurrent workers and `--no-session` for children. Thus the example does not supply persistent child conversations. It sends termination signals, but process-tree cleanup and restart behavior remain untested, especially on Windows. Do not equate this example with a durable task supervisor.

[Model configuration](https://github.com/earendil-works/pi/blob/7fd564cbb78f35f3de14d5382fea692b87ec4026/packages/coding-agent/docs/models.md) covers provider selection, compatible endpoints, custom providers and image capability metadata. It also states that changing models does not rewrite historical images and that some declared image/request limits do not yet cause history rewriting or rejection. Cross-provider continuation needs a compatibility test.

Judgment: pi offers the most direct experiment with Ada-owned context assembly in this shortlist. The likely cost is implementing and explaining orchestration and recovery around it. Reject the example as sufficient if durable child-task resumption is required; do not reject pi itself without the experiment.

### OpenCode

The [server](https://opencode.ai/docs/server/) runs locally and exposes HTTP, OpenAPI and event streams for multiple clients. The [SDK](https://opencode.ai/docs/sdk/) documents session creation, child-session listing, abort, messages and per-request provider/model selection. Its context-only `noReply` path is directly relevant to accepting a note silently. It supplies a transport mechanism; Ada still needs to decide which inputs merit no reply.

[Agents](https://opencode.ai/docs/agents/) distinguish primary agents and subagents, with configurable prompts and models. [Plugins](https://opencode.ai/docs/plugins/) can add tools and customize compaction; the compaction hook is explicitly experimental. These are useful extension points, but they do not establish full ownership of every model-bound message or stable compatibility across upgrades.

Judgment: this is the strongest candidate here for testing a custom interface over an already separated local server. Its adaptation risk is semantic rather than simply missing endpoints. Test whether personal knowledge can remain independent of projects, whether context-only notes survive compaction, and whether child results remain traceable after restart. Image passage through the chosen SDK/version and provider was not verified in this investigation; treat it as an acceptance test, not an assumed feature.

### Codex app-server

The official [app-server documentation](https://learn.chatgpt.com/docs/app-server) specifies local integration through threads and turns, resume/fork, streaming items, steering, interruption, image and local-image input, model selection, raw history injection and client-executed dynamic tools. Some operations require experimental opt-in. It documents history rollback as deprecated, so Ada should not base recovery on that endpoint. The [subagent documentation](https://learn.chatgpt.com/docs/agent-configuration/subagents) supplies a separate documented delegation mechanism.

Judgment: evaluate app-server for a delegated executor and as a reference for lifecycle design. An interface wrapper does not automatically grant control over internal context preparation, nor guarantee arbitrary provider compatibility. Test those boundaries before choosing it as Ada's sole runtime. The protocol's history and action events are promising material for explainability, but explaining a trace differs from understanding its implementation.

### Claude Agent SDK

Anthropic's [overview](https://code.claude.com/docs/en/agent-sdk/overview) describes Python/TypeScript libraries that run the Claude Code binary, with built-in tools, hooks, subagents, permissions, MCP and sessions. This is a supported embedding route, distinct from writing a tool loop with a direct model API.

[Streaming input](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode) supports image messages, queued input and interruption. The documented single-message mode has narrower capabilities. [Session documentation](https://code.claude.com/docs/en/agent-sdk/sessions) covers resumption and forking. These claims do not establish restoration of a running external process after a host crash.

Judgment: retain it as a Claude executor and behavior comparator. Do not assume interchangeable non-Claude models or complete inspectability of the executable runtime from access to the SDK. If the owner requires understanding and modifying every dependency's internals, this needs explicit resolution before adoption. If understanding the integration contract suffices, it remains viable.

### LangGraph

The [overview](https://docs.langchain.com/oss/python/langgraph/overview) describes a low-level orchestration runtime usable without LangChain, with application-defined execution and state. This makes it a useful comparison for owning the agent loop rather than adapting a coding product. Its execution graph should not be confused with the owner's proposed knowledge graph.

[Persistence documentation](https://docs.langchain.com/oss/python/langgraph/persistence) distinguishes thread checkpoints from cross-thread stores. In-memory savers lose checkpoints on restart; it identifies SQLite as a local development option. Persistence infrastructure still leaves Ada to define the meaning and correction rules of stored knowledge.

Judgment: consider it if restartable, inspectable application state proves harder to add around the other candidates than to build over LangGraph. Reject it as a shortcut to a finished assistant. Model switching, image handling, computer control and subagent scheduling would depend on the model/tool integrations and graph Ada supplies; none was tested here.

## Access is a separate decision

| Name in the brief | Verified distinction | Consequence for Ada |
| --- | --- | --- |
| OpenRouter | Its [quickstart](https://openrouter.ai/docs/quickstart) documents API-key access through a model API | An API routing option, not a complete runtime or proof of subscription portability |
| OpenCode | A client/server runtime with provider adapters | Its provider menu is not the authority for another company's entitlement rules |
| Codex | Official clients support ChatGPT subscription sign-in and separately billed API-key access, per [OpenAI authentication docs](https://learn.chatgpt.com/docs/auth) | Use the official app-server/client integration for experiments; do not infer arbitrary API access from a ChatGPT subscription |
| Claude | Model API, official Claude Code client and Agent SDK are different interfaces | Anthropic's SDK overview explicitly disallows third-party developers offering claude.ai login/rate limits without prior approval; API-key authentication is the documented baseline |

OpenCode's [provider page](https://opencode.ai/docs/providers/) currently contains conflicting Anthropic onboarding text. It mentions Pro/Max selection, then says subscription plugins are prohibited by Anthropic and no longer bundled as of 1.3.0. This is a reason to verify against the provider, not to choose whichever paragraph is convenient. For personal Ada, this report does not determine every account-specific entitlement or reinterpret contractual permission. A working OAuth adapter alone is insufficient evidence of supported use. No credentials or subscriptions were exercised.

## What Ada may need to own

These are inferred requirements to test, not approved components:

- Knowledge identity, provenance and correction propagation independent of whichever runtime holds a conversation.
- A reproducible record of which knowledge, prompt version, model and tools informed an action. Useful explanations need evidence of inputs and effects, not access to private model reasoning.
- Cross-runtime task identity and external-action records. Restoring a conversation cannot by itself undo a remote action or establish whether retrying it is safe.
- Recovery that coordinates knowledge, artifacts, runtime version and in-flight work. The compared session mechanisms do not establish this whole-system guarantee.
- Model capability checks at handoff, including images and tool-result formats.
- Optional future initiation policy distinct from task execution. Honor the owner's current choice of no preset spending cap on triggered work. Measuring usage does not require imposing a cap.

## Small experiments that decide reuse versus ownership

All scenarios below are invented from the brief. They require no further personal notes. Start with pi and OpenCode; exercise the others only where the comparison resolves a gap.

1. **Context ownership.** Inject a note without requesting a response, correct it, force compaction, restart and ask a related question. Add a mock context assembler before a model-based version. Capture exactly which source revision reaches the model. Fail if the runtime silently restores stale context that Ada cannot replace through supported interfaces.
2. **Child recovery.** Start two child tasks using a fake tool service. Kill the parent after the service records an action but before the result is acknowledged. Resume and inspect task status. Pass only if every action is accounted for without an unexplained repeat. Compare pi's example, OpenCode children and a minimal persistent LangGraph workflow.
3. **Model and image handoff.** Use two authorized providers and a generated image. Switch after a tool result, then to a text-only model. Record rejection, conversion or loss explicitly. Pass if unsupported inputs never disappear silently and context remains inspectable.
4. **Official executor integration.** Through Codex app-server and Claude streaming SDK, run one mock-tool task, interrupt it, resume and obtain its event history. Establish available authentication and version first. Measure adapter code and inaccessible decisions rather than just whether the final answer looks good.
5. **Owner explanation.** Draw the implemented message-to-tool-to-storage flow from the experiment. Ask the owner to trace a correction and failed task. Record confusing abstractions, code needing a fork, and effort to replace the runtime. This assesses Ada's specific understandability requirement.

Record package revisions, operating system, authentication class, model identifiers, input/output traces, added code, wall time and usage. Do not select a winner from documentation breadth or test count. Select the smallest proven integration that preserves the required control, or name the precise missing behavior that justifies building it.

## Remaining limits

No architecture, language, database or cloud deployment is selected. The investigation did not benchmark answer quality, inspect full dependency trees or licenses, validate Windows execution, verify remote computer control, or measure actual restoration guarantees. It also did not establish arbitrary subscription portability. These are explicit gaps for subsequent experiments, not capabilities inferred from marketing or a successful demo.
