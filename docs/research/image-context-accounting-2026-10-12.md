# Screenshot context accounting

Investigated October 12, 2026. This fixes the context planner and its desktop estimate. It does not change image fidelity or impose an output ceiling.

## Retained failure

A failed Codex 6.1 Sol interpretation retained a 3,071,926-byte request. Its current source was 732 bytes. A separate typed image message contained a JPEG URL of 2,739,710 characters, including base64 transport data. The old conversation planner multiplied serialized JSON bytes by 0.5 tokens per byte. That produced an estimate of 1,535,963 tokens before optional projection.

The image was already separate from text. [Ada's Codex transport](../../apps/server/src/codex/proposal.ts) decodes inline bytes to a temporary owned file and supplies `localImage` with the requested detail. The text transcript contains an image label. Its existing protocol check verifies the exact file bytes, excludes base64 from the transcript and removes the temporary file after the turn. The planning layer rejected the request before that transport could run.

## Harness comparison

Source refs were fetched on October 12. The checked-out reference trees were left unchanged.

| Harness | Observed mechanism | Source |
| --- | --- | --- |
| Codex | Model-visible image accounting excludes encoded data. Its resized-image fallback is 7,373 equivalent text bytes, about 1,844 tokens. Original detail can use dimension-based patch estimates. | [history.rs at a9b0815](https://github.com/openai/codex/blob/a9b0815167c27ab13719dd12d13b63e02b70d221/codex-rs/core/src/context_manager/history.rs) |
| OpenCode | Compaction estimates each typed media part separately. Its image fallback is 1,500 tokens. It combines estimates with measured prompt usage and handles provider overflow separately from payload byte limits. | [compaction.ts at 773d862](https://github.com/anomalyco/opencode/blob/773d8621d6bcd311067b225d837c917b3e83573e/packages/core/src/session/compaction.ts) |
| T3 Code | Its Codex adapter sends typed image input. Its context-handoff budget has a separate attachment allowance rather than counting encoded bytes as text. | [Codex adapter](https://github.com/pingdotgg/t3code/blob/5fe7568e871c0310c83fac0484fb84bba14d9148/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts), [handoff budget](https://github.com/pingdotgg/t3code/blob/5fe7568e871c0310c83fac0484fb84bba14d9148/packages/provider-core/src/server/handoffBudget.ts) |

The official vision guide likewise calculates image input from model-specific processing, dimensions and detail. Encoded file length is not its text-token calculation. [OpenAI images and vision](https://developers.openai.com/api/docs/guides/images-vision).

## Implementation

[Input sizing](../../apps/server/src/models/input-size.ts) counts message text and fixed request metadata separately. It excludes URLs only inside typed image parts and reserves 1,844 estimated tokens per image, following Codex's resized-image heuristic. A literal base64 string in user text or a tool argument remains text. Multiple images accumulate their reserves. Remote and inline images use the same estimate.

[Conversation projection](../../apps/server/src/conversation/context.ts) and [desktop usage](../../apps/server/src/conversation/usage.ts) share that calculation. [Task projection](../../apps/server/src/work/context-projection.ts) uses the same image-aware size for initial fitting, mandatory context and final verification. Task pressure and handoff reduction also exclude encoded image payloads.

[Task calibration](../../apps/server/src/work/context-calibration.ts) skips multimodal usage samples. An image-processing count cannot establish a text-byte ratio. Existing text-only calibration can still guide message text; fixed tool schemas and image reserves remain separate.

No request image is rewritten, resized or removed by sizing. Original owner sources and tool arguments retain their existing preservation rules. Optional history and knowledge are projected before inference. A genuine provider input-limit rejection can still trigger smaller optional projections.

## Verification

The three initial regressions failed on the old implementation. They reproduced rejection of a multi-megabyte screenshot, unnecessary task compaction and an inflated context wheel. The final 56 context checks cover encoded-size independence, remote URLs, multiple images, literal base64 text, mandatory text limits, optional projection, calibration and fake interpreter recovery. Another 69 checks passed for attachments, Codex native image transport, interpretation and model limits. Typecheck passed.

Read-only replay of the exact retained failure succeeded in a deliberately selected 32K test window with 24,565 estimated input tokens. The image, current source and canonical request remained unchanged. No model inference ran during replay. The test window is not a claim about Codex 6.1 Sol's actual context capacity.

These image reserves are estimates, not exact billing or tokenizer counts. Other models and original-resolution processing can require more tokens. The UI labels estimates explicitly, reported exact-request usage takes precedence, and provider overflow recovery remains in place. This fix does not implement native thread continuation or the separate resumable indexing work in [issue 48](https://github.com/zF4ke/ada/issues/48).
