# Codex item compatibility

Investigated on 2026-10-16. This note covers the installed Codex 0.163.0 protocol, Ada's item checks, retained diagnostics for the owner's screenshot failures, and a disposable qualification against a localhost fake provider. No real model request, account operation, daemon start, or Ada restart was performed.

## What the failed requests actually did

The failing requests were ephemeral, so neither Codex's `state_5.sqlite` thread table nor `thread_history_1.sqlite` item table retained their items. Codex's `logs_2.sqlite` retained diagnostics indexed by their exact thread IDs. These databases were opened read-only. The following table records tool names and status metadata, without copying request content or images.

| Thread | UTC time | Retained observation |
| --- | --- | --- |
| `01a14475-b852-7db0-ba8c-7f0130b05071` | 11:25:31 and 11:25:34 | Raw Responses `custom_tool_call` named `exec`. Code-mode host timing reports `outcome="interrupted"` for both calls. Tool-handler durations were 44 ms and 28 ms. |
| `01a14476-212d-7411-b59a-0775f6bc427a` | 11:25:59 and 11:26:02 | The same `exec` calls and interrupted outcomes. Tool-handler durations were 34 ms and 44 ms. |
| `01a14475-11bf-72a2-a2d2-2fbd8f41e5b7` | 11:25:24 through 11:29:23 | Ada's registered `inspect_image` calls, interspersed with Ada screen tools. These are distinct from the native `exec` calls inside image inspection. |
| `01a14475-11bf-72a2-a2d2-2fbd8f41e5b7` | 11:29:26 | Native `clock.sleep`, logged as `clocksleep`. |

Local evidence is in `%USERPROFILE%/.codex/logs_2.sqlite`, table `logs`. The first request's relevant row IDs are `56936082`, `56936083`, `56936084`, `56936087`, `56936098`, `56936099`, `56936104`, and `56936108`. The second request's relevant row IDs are `56936304`, `56936305`, `56936308`, `56936309`, `56936320`, `56936321`, `56936322`, and `56936325`. The later native sleep is row `56937243`.

These are real native-tool attempts, rather than evidence that a harmless `plan` item caused those failures. The retained logs do not contain the full projected app-server item payload or the `exec` body. The `execution_started=true` metric records handler dispatch, while the separate code-mode outcome says interrupted. That does not establish that arbitrary script instructions ran or that they caused an external effect. It also does not establish that the attempted calls were safe to accept.

Codex feedback tags for these requests report `feature.code_mode=false`, `feature.code_mode_host=false`, `feature.view_image=false`, and `feature.shell_tool=false`. They also report `feature.sleep_tool=true` and `feature.unified_exec=true`. Ada had not explicitly disabled `sleep_tool`. Current official documentation says the `unified_exec` flag ignores user opt-outs. Changing that flag alone cannot prove shell tools are absent. Sources are local rows `56936079` and `56935977`, and the [configuration reference](https://learn.chatgpt.com/docs/config-file/config-reference).

## Installed protocol

Ada's [command resolver](../../apps/server/src/codex/client.ts) checks `%LOCALAPPDATA%/Programs/OpenAI/Codex/bin/codex.exe` first, then `codex.exe` on PATH, then the npm shim. The first location was absent during this inspection. The installed npm package and `codex --version` both reported `0.163.0`. The resolved binary is:

```text
%APPDATA%/npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe
SHA256 2692C8C7BB2CF8B0AEFE638741FC90236F4B824C59578CE84994F9DE58200993
```

The installed executable exported its own protocol types with this offline command:

```powershell
codex app-server generate-ts --experimental --out artifacts/codex-protocol-0.163.0
```

The generated `v2/ThreadItem.ts` has SHA256 `9EEC6B2EE0CE090FA0C8976E0AFA5ECA07CC3B529BBBE75EAD5520291EC9F7F0`. Generated files under `artifacts/` are local inspection output, not a maintained protocol dependency.

The official [app-server item documentation](https://learn.chatgpt.com/docs/app-server#items) describes common item types, rather than an exhaustive versioned schema. The installed union contains these tags:

```text
userMessage, hookPrompt, agentMessage, functionCallOutput, plan,
reasoning, commandExecution, fileChange, mcpToolCall, dynamicToolCall,
collabAgentToolCall, subAgentActivity, webSearch, imageView, sleep,
imageGeneration, enteredReviewMode, exitedReviewMode, contextCompaction
```

The documentation calls one collaboration item `collabToolCall`; the installed schema uses `collabAgentToolCall`. Tests should cover the installed tag and continue rejecting unrecognized tags.

## Which items Ada can accept

Ada's [proposal adapter](../../apps/server/src/codex/proposal.ts) and [live adapter](../../apps/server/src/codex/live-proposal.ts) originally accepted `userMessage`, `agentMessage`, `reasoning`, `dynamicToolCall`, and `contextCompaction`. They used duplicate sets and hid the rejected tag behind the generic message "Codex used an unsupported item". This made diagnosis harder.

| Item | Treatment justified by the protocol |
| --- | --- |
| `plan` | Plain proposed text, with `id` and `text`. It can be accepted as non-executing output. Its completed item is authoritative. Ada must still require a valid native Ada proposal when tool choice is required. |
| `dynamicToolCall` | Accept only alongside Ada's existing ownership, namespace, turn, identity, tool-name, and argument checks. A string tag alone does not authorize a call. |
| `functionCallOutput` | Official documentation describes output that the host explicitly supplies through `turn/start.toolOutput`. Ada currently returns its tool results through dynamic-call responses. Do not add an unrelated output item to the accepted set without checking how it entered the conversation. |
| `hookPrompt` | Carries hook-produced prompt fragments. Ada disables inherited hooks. Its appearance would require investigation of that boundary. |
| `sleep` | The generated `SleepItem.ts` says it is emitted by the interruptible `clock.sleep` tool. It records native execution, despite having a small metadata payload. Disable the tool if Ada owns waiting. |
| `commandExecution`, `fileChange`, `mcpToolCall`, `collabAgentToolCall`, `subAgentActivity`, `webSearch`, `imageView`, `imageGeneration` | They describe native activity outside Ada's registered proposals. Do not blanket-allow them to clear a compatibility error. |
| `enteredReviewMode`, `exitedReviewMode` | They indicate a review-mode transition. Ada does not request that workflow. Keep rejected until the integration intentionally supports it. |
| Unknown tag | Reject with a bounded, sanitized tag name so later protocol drift is diagnosable. Do not attach raw item bodies to owner-facing errors. |

This follows [ADR 0002](../adr/0002-model-calls-and-delegated-execution.md). Ada owns admitted effects and observations; the trusted Codex executable is not an operating-system sandbox. An item check after native execution cannot undo an effect. Native tool exposure must also be controlled before a request starts.

## Configuration facts

The [official configuration schema](https://learn.chatgpt.com/docs/config-schema.json) accepts both a boolean and a table for `features.code_mode`. The table supports `enabled`, `direct_only_tool_namespaces`, and `excluded_tool_namespaces`. Ada's existing `{ enabled: false, direct_only_tool_namespaces: ['ada'] }` shape is valid. Replacing it with a boolean is not an established fix for these requests.

The same schema accepts `features.sleep_tool=false` or a table with `enabled=false`. Its optional mode chooses model-driven registration or always-on registration. Ada should explicitly disable it when waiting belongs to Ada. Source definitions are `FeatureToml_for_CodeModeConfigToml`, `CodeModeConfigToml`, `FeatureToml_for_SleepToolConfigToml`, and `SleepToolConfigToml` in the official schema.

`CodeModeHostConfigToml` also supports `disable_in_process_fallback`. Ada's original `features.code_mode_host=false` did not set that separate control. The qualification below tried `{ enabled: false, disable_in_process_fallback: true }`. It did not remove or deny native `exec` for this model.

The generated `ThreadStartParams` has no general `allowedTools` or `disabledTools` parameter, and the exported client-request union has no RPC for reading a thread's final native tool catalog. The official top-level `tools` table controls plan, user-input, and web-search settings. MCP deny lists apply to their named MCP server. They do not establish a general native-tool deny list. Configuration reads can establish accepted settings, but cannot prove the exact tools supplied in a subsequent model request.

## Real executable with a fake provider

[`scripts/qualify-codex-item-boundary.mjs`](../../scripts/qualify-codex-item-boundary.mjs) starts the real installed executable with a fresh disposable `CODEX_HOME`, a custom provider pointing only at a localhost HTTP server, and sanitized process environment. It uses no account credentials. The fake server emits fixed Responses SSE events, including harmless JavaScript that only returns fixture text. Only fixture processes are closed. Results go to `artifacts/codex-protocol-0.163.0/qualification.json`.

The model metadata explains the disabled-flag discrepancy. The retained catalog declares `tool_mode="code_mode_only"` for Sol, Astra, and Luna. A startup catalog override changes the tools Codex exposes without substituting a different model. The [official schema](https://learn.chatgpt.com/docs/config-schema.json) documents `model_catalog_json` as startup-only and explicitly calls per-thread overrides no-ops. The fake-provider comparison confirmed that behavior.

| Configuration | Observed result |
| --- | --- |
| Existing native-tool flags, plus native sleep and owner-input controls disabled | `functions.exec` and `functions.wait` still appear beside Ada tools. The harmless native `exec` succeeds. |
| Also disable in-process code-mode fallback | The same native tools remain and `exec` still succeeds. |
| Startup catalog changes only `tool_mode` to `direct` | `exec` and `wait` disappear. Native clock tools can remain. An injected `exec` gets an unsupported-tool result. |
| Full Ada tool metadata copy at startup, plus explicit native controls | Only the offered `ada.fixture` function appears. Injected native `exec`, `clock.sleep`, and `collaboration.list_agents` each get an unsupported-tool result. Ada's dynamic function still runs once. |
| The same catalog supplied only through `thread/start.config` | `exec` and `wait` remain. The thread setting does not apply the catalog. |

The baseline native `exec` produced no corresponding `ThreadItem` lifecycle event. The emitted items were only `userMessage` and `agentMessage`. An item-type check alone therefore cannot establish that no native code ran.

The full metadata copy changes only these model fields:

```text
tool_mode = "direct"
experimental_supported_tools = []
node_repl_disabled = true
supports_search_tool = false
```

It preserves exact model slugs, reasoning choices, context limits, input types, instructions, and other metadata. [`catalog.ts`](../../apps/server/src/codex/catalog.ts) validates the retained catalog and writes an independent temporary copy. It never edits the owner's catalog or configuration. Unknown tool modes, duplicate slugs, malformed metadata, and missing selected routes fail before a controlled model process starts. The owner's current nine-model catalog passed validation.

The final qualification passes that copy through the same startup argument shape used by Ada, `-c model_catalog_json=<JSON-quoted absolute path>`, before `app-server --stdio`. The disposable Windows path contains spaces and backslashes. That launch passed. The fake provider stays selected explicitly for the fixture, so the test cannot use the owner's subscription route.

The required thread controls also include `agents.enabled=false`, `tools.experimental_request_user_input.enabled=false`, and `tools.update_plan.enabled=false`. The older `features.multi_agent=false` alone did not hide the model's native collaboration tools. Native sleep stays explicitly disabled.

The same controlled qualification returns a valid one-pixel PNG through Ada's dynamic-tool response as `inputImage`. Codex passes pixels to the next fake-provider request in the same turn. The only item types are `userMessage`, `dynamicToolCall`, and `agentMessage`. This verifies the protocol transport and tool ownership with fixed responses; it does not measure a live model's visual reasoning quality.

A fresh-home metadata-only `initialize` followed by `model/list` returned 11 bundled models but did not write `models_cache.json` for the fake provider. A bootstrap must not assume listing always creates a retained catalog. The helper distinguishes a missing cache from malformed data, so a caller can attempt a metadata refresh only for the missing case and still refuse uncontrolled inference if no usable cache appears.

Ada's candidate launch now makes that metadata-only attempt for a missing cache, retries validation, and closes the temporary catalog with its owned client. An incompatible cache stops immediately. This behavior still depends on Codex supplying usable model metadata for that installation; a model-list result alone does not satisfy the requirement.

The actual screenshot failure was not replayed against a live model. Adding `plan` support closes a separate compatibility gap. The startup catalog and explicit native controls address the tool-exposure cause found by the real-executable qualification.
