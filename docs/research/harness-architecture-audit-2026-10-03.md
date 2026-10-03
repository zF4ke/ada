# Harness architecture audit

Research date: 2026-10-03. Ada inspection used checkout `d2794c865dc6c18570e9820969941765fe8a75c5` and the working files present during this audit. This is a focused source audit of inference, context, tools and recovery, not a claim that every code path was exercised. No model inference or paid calls ran for this research.

The useful lesson from other harnesses is to make context preparation a first-class stage before each request. Ada already has stronger operation identity and recovery requirements than a simple coding-agent loop. Keep those requirements and improve the preparation and failure boundaries around them.

## Current upstream references

These default-branch revisions were fetched from GitHub on the research date. They are research snapshots, not versions approved for Ada's experimental OpenCode route.

| Project | Revision | Files inspected |
| --- | --- | --- |
| OpenCode | `907b3bc518fa48e90e8ec24dd327d13eee71c36c` | [Compaction](https://github.com/anomalyco/opencode/blob/907b3bc518fa48e90e8ec24dd327d13eee71c36c/packages/core/src/session/compaction.ts), [session processor](https://github.com/anomalyco/opencode/blob/907b3bc518fa48e90e8ec24dd327d13eee71c36c/packages/opencode/src/session/processor.ts) |
| Codex CLI | `b172810921f89847cd310ecc496f9c901760e933` | [History](https://github.com/openai/codex/blob/b172810921f89847cd310ecc496f9c901760e933/codex-rs/core/src/context_manager/history.rs), [compaction](https://github.com/openai/codex/blob/b172810921f89847cd310ecc496f9c901760e933/codex-rs/core/src/compact.rs), [model information](https://github.com/openai/codex/blob/b172810921f89847cd310ecc496f9c901760e933/codex-rs/models-manager/src/model_info.rs), [tool orchestration](https://github.com/openai/codex/blob/b172810921f89847cd310ecc496f9c901760e933/codex-rs/core/src/tools/orchestrator.rs) |
| Pi coding agent | `83692682f095528f8b71652ddacff7075e36e893` | [Compaction](https://github.com/badlogic/pi-mono/blob/83692682f095528f8b71652ddacff7075e36e893/packages/coding-agent/src/core/compaction/compaction.ts), [agent loop](https://github.com/badlogic/pi-mono/blob/83692682f095528f8b71652ddacff7075e36e893/packages/agent/src/agent-loop.ts) |
| Cline | `39ff2359f7e08231281539696e48a166ce49270c` | [Context preparation](https://github.com/cline/cline/blob/39ff2359f7e08231281539696e48a166ce49270c/sdk/packages/core/src/extensions/context/compaction.ts), [basic compaction](https://github.com/cline/cline/blob/39ff2359f7e08231281539696e48a166ce49270c/sdk/packages/core/src/extensions/context/basic-compaction.ts) |

## Mechanisms worth learning from

OpenCode subtracts the larger of configured output tokens and its compaction buffer from the context window. It budgets the summarizer separately, keeping its output at or below 4,096 tokens and checking that the summary request fits before invoking it. Its session processor detects three consecutive calls with the same tool and input and routes that event through its permission policy. These are distinct concerns. Request budgeting prevents overflow; repeated-call detection notices wasted work. Ada should adopt the distinction without copying an extra owner approval flow.

Codex separates retained context from model-visible history. Tool-output truncation affects live history while full rollout payloads remain retained. Compaction stores replacement history and checkpoint metadata together, then recomputes token usage. Its estimates still include byte heuristics, so open source does not establish universally exact token counting. Model metadata supplies context limits and effective-window information separately from tool orchestration. The tool orchestrator owns approval, execution environment and retry decisions rather than leaving them inside every tool implementation.

Pi keeps compaction logic as pure functions and puts session I/O outside them. Its token estimate uses the latest valid provider usage plus estimated messages appended since that usage. Edited or compacted projections invalidate stale usage. Its default reserve is 16,384 tokens, which is a policy choice, not a suitable constant for every local model. The agent loop validates arguments before execution, takes steering messages at safe turn boundaries, and refuses to execute tool calls from an output stopped by the length limit. Tools declare whether execution must be sequential.

Cline's current context preparation distinguishes message budget from request overhead. It accepts previous-request input-token observations and an explicit overflow-recovery mode. Its basic strategy folds history without a summarizer model, preserves user requests and selected answers, and records summaries of dropped tool activity. A deterministic fallback is valuable when the oversized input cannot fit into the very model being asked to summarize it. Do not import Cline's summary-as-system-notice convention into Ada without considering Ada's evidence and authority rules.

All observations above describe the linked source revisions. They do not compare completion quality, throughput or recovery durability under fault injection.

## Ada mechanisms already in place

[`models/local.ts`](../../apps/server/src/models/local.ts) uses native Chat Completions tools, pins continuation to server and model, and preserves request-scoped usage. [`models/tool-proposals.ts`](../../apps/server/src/models/tool-proposals.ts) checks termination, identity, JSON, tool name and schema before returning proposals. No tool runs inside the direct adapter.

[`work/store.ts`](../../apps/server/src/work/store.ts) records admitted operations under effect keys, task revisions and generations. [`work/coordinator.ts`](../../apps/server/src/work/coordinator.ts) persists model requests before dispatch, aborts obsolete task generations and reconciles uncertain operations after restart. A missing model record remains uncertain instead of causing blind replay. These mechanisms should remain authoritative when modules are split.

[`conversation/context.ts`](../../apps/server/src/conversation/context.ts), [`context-policy.ts`](../../apps/server/src/conversation/context-policy.ts) and [`tool-result.ts`](../../apps/server/src/conversation/tool-result.ts) already provide bounded interpreter projections and retrieval previews. [`work/context.ts`](../../apps/server/src/work/context.ts) preserves operation references in handoffs and calibrates pressure only from request-scoped observations. Local settings now distinguish server, model, context, output cap and generation profile. The architectural task is to make these policies consistent across interpreter and work requests, not to add another model wrapper.

## Baseline gaps and experiments

These findings describe the pre-repair checkout. The repair section below records what changed; the remaining limitations identify work still open.

1. **Prepare work context before its first request.** WorkCoordinator checks pressure only when `state.messages.length > 1`. It then asks for `compact_task_context` using the same assembled system, goal, history and knowledge payload. Oversized initial knowledge has no bounded projection here; a later oversized compaction request may also fail before producing a handoff. Build a small pure work-request preparation module that preserves owner intent and complete tool groups, bounds optional knowledge and previews, and returns omission references. Test an initial request larger than a 32K window and a later history overflow. Both must reach a valid native tool request without losing the exact goal or replaying an operation.

2. **Resolve effective request limits once.** `ModelService.contextLimits()` supplies an output cap only for local routes. Interpreter uses a 2,048-token fallback; WorkCoordinator passes an undefined cap into a pressure function whose default is zero. The CLI context window is hard-coded at 1,048,576. Return evidenced context limits, configured output reserve and template overhead from one route-policy module, retaining unknown values explicitly. Do not treat a provider's maximum output capability as the owner's desired generation budget. Test a small local window and two enabled remote endpoints with different limits using fixtures, without paid inference.

3. **Track estimate evidence by exact request identity.** Work pressure uses the maximum observed tokens-per-byte ratio with a margin. Interpreter uses a fixed conservative byte ratio. Neither inspected path obtains an exact native tokenizer count. Add optional counting support where the running server exposes it, plus a request fingerprint and provenance on observations. Invalidate calibration after model, template, tool catalog or projection changes. Compare estimated and actual input tokens on the already downloaded models using synthetic multilingual text, JSON schemas and images. Keep bounded overflow recovery because exact counts can still omit server-added tokens.

4. **Bound repeated corrections by progress.** WorkCoordinator increments `modelFailures` for missing or invalid proposals and uses it for backoff, but the inspected correction chain has no terminal threshold. A valid repeated decision also resets that failure count. Effect keys prevent replay of one admitted operation; they do not detect the same ineffective action proposed under new identities. Add a bounded correction policy and a progress signature containing tool, normalized arguments, task revision and observed result identity. Trigger a retained diagnostic or a different retrieval step after repeated unchanged failures. Test three identical invalid proposals and repeated empty successful reads. A legitimate poll with a changed observation must remain allowed. Owner authorization remains unchanged.

5. **Split the coordinator at durable boundaries.** Keep scheduling and claim ownership in WorkCoordinator. Extract request preparation, model-result classification and tool-dispatch planning behind narrow interfaces. Persistence owns admission and observation transactions; adapters own transport and parsing; tool modules own execution and reconciliation. Avoid a generic middleware framework that obscures which transaction commits an effect. Test restart between admission, dispatch, observation and continuation commit before claiming a refactor preserved recovery.

6. **Qualify model settings without changing the owner's route.** Store exact artifact, runtime, template, context, output and sampling settings with qualification evidence. Run schema, streaming, continuation, cancellation and bounded full-task cases under a separate identifier. Compare completed tasks, corrections and latency across GPT-OSS, Gemma and the working Qwen. A successful load or a leaderboard score cannot establish useful tool behavior on Ada's full catalog. Save measured observations separately from suggested settings.

These experiments preserve ADR 0001's local transactional runtime and ADR 0002's Ada-owned context and tool admission; wrapping another harness would contradict those decisions.

## Codebase audit and repairs

The implementation review covered model adapters/configuration, interpreter projection and commits, task admission/recovery, tool receipts, renderer model state, persistence workers/migrations, knowledge imports/assets/sync, HTTP listeners, home migration, self-change and installer phases. Source inspection and focused fixtures establish the findings below; this is not an exhaustive security proof or a live qualification of every model.

Ada's useful design patterns are concrete. Adapters transport native requests without executing tools. Injected transports and process runners make fault tests possible. Persistence owns transactional admission and observation. Durable IDs and generations separate an action's authority from a provider response. Protocol modules share validated configuration types across desktop and server. Small renderer modules separate selection, pricing, connection settings and motion. Keep these separations.

The following gaps were repaired:

- One local settings entry carried context/output/image/sampling choices into a different model. Settings now persist by normalized endpoint and exact Model ID, restore on return, migrate the legacy active entry and use named shared bounds/defaults.
- Task compaction ignored output allowances and could send oversized receipts to its summarizer. The shared model budget reserves output and template overhead. A pure task projection module produces bounded, inspectable receipts before inference, preserves exact source/native call identities, and leaves full results in durable history. Local context rejection permits two smaller projections without tool replay.
- Repeated missing/invalid tools could retry without a semantic repair ceiling. Both conversation and task processing now permit three correction calls, separately from transient connection retries. The conversation counter persists with prepared requests and survives restart.
- Checkpoint restoration could leave the model picker showing stale settings and an obsolete draft. Restore notification and rereading on open update state; only persisted local-setting changes reset the draft. Metadata refresh retains unsaved edits.
- A newest-first valid chain of 12,000 knowledge revisions overflowed the recursive snapshot ancestry walk. Iterative traversal now accepts the same history in either order while retaining cycle and parent validation.
- Malformed absolute HTTP request targets could throw outside async request error handlers. Local and device listeners now return 400. Raw-socket regressions prove healthy subsequent requests still succeed.

Configuration validation moved out of ModelService into its own module. Budget, repair policy and task projection have small interfaces and separate implementations. The coordinator remains the largest server module because it combines scheduling, admission and dispatch. Its next split should follow those actual responsibilities and retain transaction/fault-injection coverage, rather than introducing generic middleware or a global constants file.

## Remaining limitations

- Text budgeting uses a conservative UTF-8 byte estimate and valid single-request usage observations. It does not have an exact tokenizer for every route. Inline image bytes currently count like text, which can reject image-heavy context prematurely. Provider-aware image accounting needs separate evidence and tests.
- Local output limits are explicit and sent to the runtime. Remote output ceilings remain unknown where an adapter/catalog supplies no evidence; the named output reserve is a fallback policy, not a claimed provider maximum. LM Studio discovery now supplies actual loaded context separately from advertised capacity. Other runtimes and unavailable metadata still require a matching manual context setting.
- Installer bookkeeping after binary publication lacks a durable crash-recovery receipt like home migration. The audit identified the gap but did not reproduce data loss. Fault injection at that phase is required before changing recovery semantics.
- Tool-schema selection and repeated unchanged successful reads still deserve task-quality experiments. The new semantic repair cap stops invalid output, not every possible unproductive but schema-valid loop. Neither file-size limits nor a passing load establish intelligence or model reliability.

## Verified result

Implementation revision: `097cb3530c7f7abd4e2bee3183e640f37dcf1a83`. The clean full suite passed all 566 tests with no skipped or cancelled tests. Typechecking passed. Native model-picker checks passed against the packaged revision, including per-model settings, restoration, motion, reduced motion, keyboard handling and minimum-width layout. Four accessibility checks reported zero violations; native composition left contrast checks for manual screenshot review. The personal-ui and frontend-design review found no further production UI changes necessary.

The production inventory contains 250 TypeScript files and about 20,600 lines. The largest modules are the task coordinator at 674 lines, transactional task store at 605, HTTP routing at 532, and desktop conversation client at 517. Line counts identify review candidates, not automatic split rules. Separate scheduling, route handling and request state where their interfaces become simpler; keep transaction boundaries explicit.

The verified portable package is `release/Ada-harness-audit`. After the owner closed the desktop, installation completed and the running server reported the expected implementation revision with no runtime failure or maintenance state. The active Qwen local route and its 32,768-token context, 2,048-token output allowance and generation profile survived the update and migrated into saved per-model settings. The desktop was reopened. No paid inference or live qualification of the downloaded GPT-OSS or Gemma models was performed in this audit.

## LM Studio discovery follow-up

Installed implementation revision: `f934a11796cf218a84860954f1008ee17b6ec56f`. Native inventory discovery resolves loaded aliases, actual context, vision/tool metadata and quantization. A bounded metadata cache supplies interpreter and task budgets; context rejection invalidates it. Compatible local servers retain manual settings through the standard model-list fallback. Discovery does not load, unload or select models, and preserves explicit output, sampling and saved image choices.

The discovery implementation passed the 576-test full suite. After the final alias-label adjustment, all 22 focused local-model tests and the source-identity test passed on the rebuilt package. Native UI checks covered automatic discovery, read-only loaded context, incompatible output allowances, missing tool support, endpoint races, duplicate names and long aliases. Four accessibility checks reported zero violations; contrast remained a manual screenshot review. Personal-ui and frontend-design checks passed.

The installed server was healthy and its discovery endpoint successfully read six language models from the owner's running LM Studio, excluding the embedding model. No model was loaded during that check. Saved Qwen settings remained unchanged, and the desktop was reopened. No inference calls were made for live discovery verification.
