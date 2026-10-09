# Rejected native tool calls

Inspected the existing official reference checkouts without installing dependencies or running either harness. Codex commit `14c8b7771ab2b617a131f5d8e55e98d18e56ed09`; OpenCode commit `663fbd7573705c13fcb3a4adabf53312e1e3ae59`.

## Reference behavior

Codex handles each tool call through its registered runtime. Recoverable handler errors become a failure response for the original call rather than a failed model response. Fatal errors still stop execution. The result retains its call identity and success status. [Call dispatch and failure response](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/tools/parallel.rs#L100), [Native result construction](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/tools/context.rs#L577).

OpenCode's SDK repair converts an invalid call into its internal invalid tool with the requested name and validation error. That tool returns an explicit model-visible error. It also lowercases a name when an exact known lowercase tool exists. Ada should preserve the error-result mechanism without guessing a different action from a malformed name. [Repair](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/session/llm.ts#L296), [Invalid tool result](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/tool/invalid.ts).

OpenCode normalizes schemas for its OpenAI and Azure adapters, including converting constants to singleton enums and omitting unsupported schema constraints. Its original application tool contract remains separate. This is evidence for connector-specific schema lowering, not evidence that every OpenRouter provider needs the same lossy translation. Ada keeps its existing qualified translation and full runtime validation. [Schema normalization](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/provider/transform.ts#L1492).

## Ada's confirmed defect and fix

Ada validated a completed provider response before constructing its assistant continuation. A schema or unknown-tool failure therefore lost the original call arguments, identities and opaque reasoning. The next correction knew a schema path but could not see what the model proposed.

Completed rejected Chat Completions and Zen responses now retain their exact assistant continuation on the failed model attempt. Only unique nonempty call identities and valid function names can be replayed. Invalid names receive bounded name diagnostics, while arguments stay out of those diagnostics. No rejected proposal is admitted or executed. A rejected multi-call response retains whole-batch rejection, so valid sibling calls cannot create effects that the model might mistake for an atomic commit.

Fake transport tests reproduced the missing continuation and missing name diagnostic before the fix. Tests now cover opaque reasoning, stable call identities, durable recovery without another inference call, invalid names and duplicate identities. Conversation and task correction append a matching failure result for every retained call. Repeated correction preserves those native groups while replacing only generated guidance. Tests also exercise Responses call/output pairing and successful task recovery after two rejected native batches.
