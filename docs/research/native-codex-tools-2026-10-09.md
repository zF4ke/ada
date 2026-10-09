# Native Codex tools in Ada

Research date: 2026-10-09. Primary source pin: [OpenAI Codex 14c8b7771ab2b617a131f5d8e55e98d18e56ed09](https://github.com/openai/codex/tree/14c8b7771ab2b617a131f5d8e55e98d18e56ed09), inspected in `artifacts/reference-codex`.

## Failure and change

The disposable synthetic memory-review qualification used GPT-6.1 Sol with medium reasoning. Its former transport offered one `ada_response` function and described Ada tools inside serialized text. The model repeatedly printed a JSON response envelope as assistant text without making the required native function call. Ada correctly rejected that text. The failure exposed unnecessary translation between the model's actual function catalog and the functions described in its input. See the [qualification fixture](../../artifacts/memory-quality/quality-review.ts) and [synthetic protocol diagnostic](../../artifacts/memory-quality/diagnose-review.ts).

Ada now registers each requested tool's actual name, description, and argument schema through `thread/start.dynamicTools`. The protocol explicitly supports these client-supplied definitions, although the field remains marked experimental. [Thread protocol](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/app-server-protocol/src/protocol/v2/thread.rs#L144-L151).

Codex sends native calls to its client and routes that client's content and success flag back to the model by call ID. Its integration tests check exact thread, turn, call identity, arguments, and the resulting function-call output. This lets Ada supply the native tool response while retaining its own admission and execution. [Response handling](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/app-server/src/dynamic_tools.rs#L18-L55), [native call integration test](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/app-server/tests/suite/v2/dynamic_tools.rs#L475-L504).

## Model-driven tool exposure

Registering native schemas alone did not fix the genuine route. Read-only cached metadata identified GPT-6.1 Sol as `code_mode_only`. Codex's effective tool mode can come from the model, and its tool planner hides ordinary nested tools in that mode. Ada disabled the code-mode host, leaving the registered functions unavailable to this model. Medium reasoning failed four diagnostic calls, and a low-reasoning baseline also failed. This was a tool-exposure problem, not evidence that reducing reasoning would solve it. [Effective-mode policy](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/tools/spec_plan.rs#L189-L196), [direct visibility filtering](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/tools/spec_plan.rs#L867-L893).

The supported per-thread `features.code_mode` configuration now sets `enabled: false` and `direct_only_tool_namespaces: ["functions"]`. Ada also disables `features.code_mode_only_strict_3p_tools`. Codex converts those namespace tools to `DirectModelOnly`, which bypasses nested-tool hiding; its strict third-party pass would otherwise defer eligible tools afterward. Other Codex tools remain disabled by Ada's existing per-thread configuration. [Namespace override and strict policy](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/tools/spec_plan.rs#L575-L645), [upstream direct-functions test](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/tools/spec_plan_tests.rs#L1453-L1494).

An isolated genuine medium-reasoning call with this per-thread override produced the actual native `inspect_knowledge_processing` proposal in 14.03 seconds. The executable and model route stayed the same. This qualifies that exposure correction for one call; it does not yet qualify the full memory-review outcome. [Diagnostic result](../../artifacts/memory-quality/direct-exposure.json).

## Ada's boundary

The [session](../../apps/server/src/codex/session.ts) validates arguments and owns call identities. Repeating the same ID and arguments reuses its acknowledgment; changing that identity's arguments is rejected. The [collector](../../apps/server/src/codex/proposal.ts) retains cloned arguments and native IDs for all distinct valid calls in the completed turn. Independent calls can form one proposal group. Their acknowledgment explicitly says `recorded: true`, `executed: false`, and asks the model to end the turn. It supplies no invented observation.

The callback provides thread, turn, and call IDs, but no model-generation batch ID. Collecting a whole turn therefore permits another distinct call after acknowledgment. Ada's exclusive-tool and resource contracts still apply; this grouping does not mechanically prove that ordinary calls are independent. The model must not treat a proposal acknowledgment as an observation for a dependent operation.

Ada admits that group through its existing journal and resource contracts. Codex built-ins and inherited connectors remain disabled, and unsupported item types invalidate the response. Cancellation, incomplete turns, and route substitution publish no executable result. Schema errors return bounded validation feedback for same-turn correction.

Assistant text is suppressed whenever native proposals exist. Optional tool requests can return ordinary text; required requests need a native call. Literal JSON is never parsed into actions. Schemas no longer appear a second time inside the serialized conversation. This removes the wrapper conversion and duplicated schema input. It does not establish a measured latency improvement or make Codex a raw model API.

## Verification and limits

All 24 fake-server [Codex protocol tests](../../tests/codex.test.ts) passed in the normal build. They cover native registration, stable IDs, distinct calls, correction, cancellation, images, route identity, boundary rejection, and rejection of textual action envelopes. [Test output](../../artifacts/oct9-native-codex-tests.log).

Genuine-route quality qualification was still running when this note was written. No live quality or speed improvement is claimed here. Ada continues using fresh ephemeral threads per request; persistent native thread reuse is a separate experiment. [ADR 0002](../adr/0002-model-calls-and-delegated-execution.md) retains Ada's ownership of context, task intent, memory, and effects.
