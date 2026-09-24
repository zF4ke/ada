# Token-aware embedding segmentation

Checked 2026-09-25 using public documentation, package metadata, source code, and Ada's current implementation. No embedding calls were made. This recommendation preserves ADR 0001's replaceable indexes and authoritative source revisions.

## Provider constraints

OpenAI's embedding API documents a maximum of 8,192 tokens per input, nonempty input, at most 2,048 entries in an input array, and 300,000 tokens summed across a request. These are request limits, distinct from account rate limits. [OpenAI API reference](https://platform.openai.com/docs/api-reference/embeddings/create)

OpenRouter accepts string batches and returns embeddings with input indices; its published request schema does not establish a separate universal batch-token ceiling. Today's public embedding catalog reports `openai/text-embedding-3-small` with `context_length: 8192`. The observed tokenizer label is `Other`, which is insufficient for choosing an implementation. Do not infer permission to exceed upstream limits from missing router metadata. [OpenRouter request schema](https://openrouter.ai/docs/api/api-reference/embeddings/create-embeddings), [public catalog](https://openrouter.ai/api/v1/embeddings/models)

OpenAI's own tokenizer map assigns `text-embedding-3-small` to `cl100k_base`. Use this explicit mapping, not a chat-model tokenizer or the tokenizer library's default. [OpenAI tokenizer source](https://github.com/openai/tiktoken/blob/main/tiktoken/model.py)

Recommendation: use a conservative 8,000-token maximum for the exact transmitted string, bounded further by any lower selected-provider limit. Pack requests by both input count and aggregate tokens. Ada's existing maximum of 100 items per storage batch is a local policy; even 100 individually valid 8,000-token inputs exceed the upstream aggregate allowance. Keep provider errors visible and never silently truncate or switch models.

## JavaScript tokenizer choice

Recommend pinning `gpt-tokenizer` 4.0.0, observed as the current published version, and importing `gpt-tokenizer/encoding/cl100k_base`. Its package supplies ESM and CommonJS exports, and it implements tokenization in JavaScript. This suits Ada's esbuild `node24` CommonJS bundle without a native binary or separate WASM asset. Source compatibility is promising; actual packaged Windows execution still needs a smoke test. [Package metadata](https://registry.npmjs.org/gpt-tokenizer/4.0.0), [package source](https://github.com/niieani/gpt-tokenizer/blob/main/package.json), [encoding entry](https://github.com/niieani/gpt-tokenizer/blob/main/src/encoding/cl100k_base.ts)

Count ordinary document strings with `encode(text, { disallowedSpecial: new Set() }).length`. Leave special-token allowance unset. This treats literal strings such as `<|endoftext|>` as ordinary text instead of rejecting or interpreting them as control tokens. Verify this behavior against the pinned release. [Encoder source](https://github.com/niieani/gpt-tokenizer/blob/main/src/GptEncoding.ts)

The `tiktoken` JavaScript package is an alternative with WASM bindings; its repository also documents the pure-JavaScript `js-tiktoken` option. WASM adds asset-loading and initialization considerations to Ada's CJS packaging. There is no identified requirement here that justifies those additional moving parts. Neither third-party JS implementation is an official OpenAI SDK guarantee of token parity. [Tokenizer alternatives and runtime guidance](https://github.com/dqbd/tiktoken)

## Preserve exact source spans

Use half-open UTF-16 indices, `source.slice(start, end)`, matching Ada's existing evidence-span validation. JavaScript strings and slicing use UTF-16 code units, not UTF-8 bytes or visible-character counts. [ECMAScript string specification](https://tc39.es/ecma262/multipage/text-processing.html#sec-string.prototype.slice)

Do not split token IDs and decode them to reconstruct source segments. OpenAI's implementation explicitly warns that token decoding may be lossy because token boundaries need not be valid UTF-8 boundaries. Its token-offset helper also uses character offsets, not JavaScript UTF-16 offsets. [OpenAI decoding implementation](https://github.com/openai/tiktoken/blob/main/tiktoken/core.py)

Split the original string at valid boundaries and tokenize each resulting exact substring. Preserve CRLF, indentation, combining characters, and repeated whitespace. Do not normalize Unicode, trim segments, or recreate text by joining parsed words. Reject malformed lone-surrogate input for embedding with an explicit error while retaining the source; silently replacing it would create a different embedded representation.

Prefer paragraph, line, sentence, and grapheme boundaries. `Intl.Segmenter` provides indexed sentence or grapheme segments, but boundary behavior is locale-sensitive and implementation-dependent. Persist segmentation policy and runtime/ICU identity if it contributes to the result. A pathological grapheme can itself exceed the budget, so the final fallback is a code-point-safe cut that never splits a surrogate pair. [ECMAScript internationalization specification](https://tc39.es/ecma402/#sec-intl.segmenter.prototype.segment)

## Minimal segmentation algorithm

The following choices are engineering recommendations, not provider prescriptions or established optimal retrieval settings.

1. Produce contiguous source ranges using a small structure scanner. Prefer section and paragraph breaks in prose; preserve fenced blocks, list items, and table rows when they fit. For unfamiliar text, retain lines and fall back to safe character boundaries. Parsing provides candidate boundaries, never replacement text.
2. Pack adjacent ranges toward a versioned retrieval target, initially around 800 tokens as a tunable starting point. Short records remain whole. A large coherent block may use more than the target if below the hard maximum; oversized blocks split into smaller ranges. This avoids applying one fixed character width to every kind of document.
3. Count the exact candidate payload after any metadata prefix. If oversized, retreat to an earlier candidate boundary or shorten at a safe midpoint and count again. Require strict positive progress. Prefix token counts can change when text is extended; do not assume a binary search proves the globally maximal fitting prefix. A fitting range is sufficient.
4. Start the next range with up to roughly 80 tokens of exact preceding source as overlap, preferentially at a suitable boundary within the same section. Recount the complete next payload. Reduce or omit overlap when it prevents new content from fitting. Enforce `nextStart > previousStart` and `nextEnd > previousEnd` until complete.
5. Store source revision, segment ordinal, UTF-16 start/end, token count, input hash, and representation version. Assert `segmentText === source.slice(start,end)`, no uncovered interval, and inclusion of the final source suffix. Empty sources yield no embedding, with an explicit status.

For structured non-source records, the searchable string is a derived representation. Its offsets must refer to that named representation, not falsely claim to be source-evidence spans. If title/header context is prepended, keep it separate from the quoted span and include it in the exact payload hash and token count. Initially avoiding repeated prefixes is simpler.

## Queries, batches, and generations

Count queries using the same tokenizer. A fitting query remains one input. Segment a long query without losing its tail; retrieve for every segment and combine candidates at the record level while retaining which segment matched. Rank fusion is a reasonable baseline. Do not average all segment vectors by default because that can conceal a narrow question. If a local query or batch-work limit is reached, return a clear incomplete/error result rather than presenting partial coverage as complete.

Validate every transmitted input immediately before dispatch. Use both count and token-sum checks, and map returned vectors by index. Retryable transport failures must retain attempt identity and accounting; request-size errors should lead to an explicit replan, never silent source modification.

Extend the existing generation contract beyond model/dimensions to include tokenizer package/version and encoding, segmentation policy/parameters, derived-input representation, prefix policy, and normalization. A changed contract requires a fresh generation and segment rebuild. Keep the old generation available during construction, expose coverage, and switch the active generation only under an explicit completeness policy. Never mix old whole-record vectors with new segment vectors as though they had identical meaning.

Store each vector against generation, source/record revision, segment identity, and exact payload hash. On asynchronous completion, recheck revision eligibility and deletion before storing. Retrieval should group segments under their parent revision so overlap does not count as independent evidence or artificially dominate results.

## Validation before adoption

Test exact reconstruction coverage and bounds for Portuguese text, CJK without spaces, Arabic, emoji surrogate pairs and ZWJ sequences, decomposed accents, CRLF, long URLs, JSON, code fences, tables, and literal special-token strings. Include a very long single line, a source whose only relevant fact is at the end, malformed surrogates, and overlap near the maximum.

Add aggregate-limit tests with individually valid inputs, a long query with multiple topics, and generation changes during an in-flight embedding request. Smoke-test the bundled CJS tokenizer on Node 24 Windows and the packaged server. Compare pinned token counts against official `cl100k_base` fixtures. No live provider call is required to establish source-span preservation or request-packing correctness.
