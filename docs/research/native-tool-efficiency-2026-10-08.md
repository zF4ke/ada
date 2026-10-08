# Native conversation tools and OpenCode comparison

Inspected OpenCode's official repository at commit `663fbd7573705c13fcb3a4adabf53312e1e3ae59`, cloned into ignored `artifacts/reference-opencode`. No dependencies were installed and no OpenCode process or local model was started.

## Failure reproduced in Ada

Read-only owner metadata showed two GLM schema failures. The first correction contained errors from unrelated consequence variants. The second identified a missing statement scope field, followed by unrelated knowledge variants. Ada previously took the first 16 Ajv errors. A discriminated union can exhaust that allowance before reaching the relevant variant.

The deterministic native-tool regression reproduced this with a reply containing `meaning` instead of `text`, and with a statement missing `scope.entities`. Before the change, two diagnostic assertions failed. The shared diagnostic formatter now excludes variants whose constant fields contradict the supplied discriminator. This changes diagnostics only. Ada still validates the complete original schema and rejects every invalid proposal before effects. Unknown discriminators retain the original diagnostic. Five regression cases pass, including independent array entries and rejection of extra action fields.

Conversation instructions now explain the fields for replies, notes and task starts. Ordinary replies do not require structured memory writes or searches. Meaningful owner guidance and quiet notes remain retainable.

A subsequent genuine GLM qualification exposed a second defect. Semantic commit rejected a statement missing its note assignment, but the interpreter discarded the worker's deliberate validation message. Corrections now forward that bounded message, list valid note indices and the proposed statement assignments, and omit the rejected text. A real worker-backed regression failed before the change and now commits the corrected note and reply in two calls with one retained statement and no task. The prompt and schema field description explain that statements must target a note or tentative consequence, never a reply. No new provider-specific schema keywords were introduced.

## What OpenCode does

- Its SDK path passes the prepared output limit and abort signal to streaming inference, and defaults SDK retries to zero. Ada adopts explicit cancellation and keeps retries under its coordinator. The owner prefers provider defaults for cloud output, so Ada does not adopt OpenCode's extra generation ceiling. [Inference options](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/session/llm.ts#L295)
- Invalid tool repair lowercases a known tool name or routes the failure into an explicit invalid-tool result. It does not launch another model solely to repair arguments. Ada keeps rejected calls recorded and returns focused correction data; silently repairing source meaning would conflict with Ada's evidence authority. [Repair path](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/session/llm.ts#L296)
- Output allowance is the lower of the model's published output limit and the configured limit. A large context window does not mean every conversational response needs the model's maximum output allowance. [Output policy](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/provider/transform.ts#L1481)
- Repeated identical tool input triggers its loop policy. Ada should detect repeated retrieval without new evidence, while allowing a necessary different read. [Repeated tool detection](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/session/processor.ts#L355)
- Compaction bounds serialized tool output, prunes older results and protects recent turns. These are useful patterns; its numeric thresholds belong to its workloads and should not be copied into Ada. [Compaction policy](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/session/compaction.ts#L28)

The diagnostic regression proves actionable corrections and unchanged validation. It does not prove that GLM will always choose the correct consequence or finish without another call. End-to-end qualification must exercise the full conversation schema and retrieval path, not just a tiny synthetic tool.
