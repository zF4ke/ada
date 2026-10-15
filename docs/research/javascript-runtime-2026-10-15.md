# Persistent JavaScript execution

Ada now evaluates JavaScript in a real Node process owned by one task. Lexical variables, functions and awaited imports survive later calls. The worker uses Node's built-in REPL evaluator rather than rewriting declarations into a prompt or replaying earlier code.

## Public source inspected

The local `artifacts/reference-codex` checkout is OpenAI Codex commit `14c8b7771ab2b617a131f5d8e55e98d18e56ed09`, under Apache-2.0. These files informed the design:

- `codex-rs/core/src/unified_exec/process_manager.rs` separates owned process identity from individual input interactions.
- `codex-rs/core/src/unified_exec/async_watcher.rs` settles completion independently of the next model call and bounds output events.
- `codex-rs/core/src/unified_exec/head_tail_buffer.rs` makes output omission explicit.
- `codex-rs/guardian-context/src/node_repl.rs` renders bounded completed REPL evidence without creating another authoritative store.
- `codex-rs/core/src/tools/handlers/extension_tools.rs` invokes extension runtimes through an adapter. This checkout does not contain the private Node REPL implementation.

Ada reuses its existing Windows job ownership and operation journal. No private Codex executable, SDK or instruction body was copied. The new worker is an Ada implementation using public Node modules.

## Ownership and retained evidence

The deferred `javascript` family contains evaluation, polling and reset tools. Every evaluation gets fresh admission and owns local, workspace and task-JavaScript resources while pending. An idle worker releases those evaluation leases, allowing ordinary file and browser tools to continue. Task completion closes idle workers automatically; a pending cell must first finish or be cancelled.

The job owns descendants, including detached Node children. Stop, reset, coordinator shutdown and task cleanup cancel that tree. A host timer can terminate a synchronous infinite loop without blocking the server. Restart recovery probes the recorded job identities and reports lost variables. It never replays code.

Typed output distinguishes stdout, stderr, helper text, expression results, images and background output. Images are real workspace files with hashes and byte counts; base64 bodies do not enter the tool result. Output has explicit size and omission fields. Completed observations use the existing operation journal and `read_task_history`, including after context compaction.

## Qualification and limits

Real Node and native-job tests cover variable and import reuse, awaited evaluation, polling, runtime and syntax errors, image bytes, output limits, task ownership, descendant cancellation, timeout and restart. Fake-provider coordinator tests exercise discovery, yielded cells, ordinary file work while idle, variable reuse, compaction, exact evidence recovery and automatic cleanup. No model inference is involved.

The worker has normal user access, like Ada's shell tools. It is not a sandbox. It does not supply Codex's browser objects or host-specific SDKs. Browser-object adapters can use this persistent process later. Image outputs currently provide verified file descriptors for existing import and inspection tools. The pinned Node 24 evaluator's error routing is covered by runtime and awaited-error regressions.
