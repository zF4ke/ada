# Requested local model artifacts

Checked 2026-10-03 against publisher APIs, model cards and inference-engine source. The owner requested `openai/gpt-oss-20b` and `google/gemma-4-26B-A4B-it`, both specifically Q3_K_M. Both have downloadable GGUF artifacts. This research did not download, load or select either model.

## Exact files

These are Bartowski conversions of the requested upstream models. Bartowski is the quantization publisher, not OpenAI or Google. Immutable revisions below avoid silently downloading a later conversion.

| Requested model | Exact file | Bytes | Decimal GB | GiB |
| --- | --- | ---: | ---: | ---: |
| gpt-oss-20b Q3_K_M | `openai_gpt-oss-20b-Q3_K_M.gguf` | 11,559,186,496 | 11.56 | 10.77 |
| Gemma 4 26B A4B IT Q3_K_M | `google_gemma-4-26B-A4B-it-Q3_K_M.gguf` | 13,019,981,440 | 13.02 | 12.13 |

The sizes and SHA256 values come from the repositories' file metadata, rather than estimates from parameter counts. [GPT-OSS metadata](https://huggingface.co/api/models/bartowski/openai_gpt-oss-20b-GGUF?blobs=true), [Gemma metadata](https://huggingface.co/api/models/bartowski/google_gemma-4-26B-A4B-it-GGUF?blobs=true).

GPT-OSS revision `e39ba3aa000c47c83dacdc9e1ca2c9dd0808c205`:

- [Exact download](https://huggingface.co/bartowski/openai_gpt-oss-20b-GGUF/resolve/e39ba3aa000c47c83dacdc9e1ca2c9dd0808c205/openai_gpt-oss-20b-Q3_K_M.gguf)
- SHA256 `7db29251d05f1a6a0c8ebaf89cdca8c5e6ce3a97c33cbf3723307a91ab578eba`

Gemma revision `10f3b41bcf8d3047f4e136e7197ffc2dd1654c9d`:

- [Exact download](https://huggingface.co/bartowski/google_gemma-4-26B-A4B-it-GGUF/resolve/10f3b41bcf8d3047f4e136e7197ffc2dd1654c9d/google_gemma-4-26B-A4B-it-Q3_K_M.gguf)
- SHA256 `4826221b7a285284b65222537f58ebfc6880290ff5441e13bfb1a7ca4d65df21`
- Optional BF16 vision projector adds 1,194,828,000 bytes. Text-only qualification can omit it. [Projector](https://huggingface.co/bartowski/google_gemma-4-26B-A4B-it-GGUF/blob/10f3b41bcf8d3047f4e136e7197ffc2dd1654c9d/mmproj-google_gemma-4-26B-A4B-it-bf16.gguf).

## What the recommendation misses

The quoted whichllm weights of 8.5 GB and 10.5 GB understate these exact files. Both exceed the quoted 7.5 GB VRAM budget before context buffers and runtime allocations. Partial GPU offload and system RAM are required. The quoted 64.0 and 60.6 tokens per second are unverified predictions, not measurements on this desktop.

GPT-OSS Q3_K_M is mixed quantization. Its publisher retains all feed-forward expert weights as MXFP4_MOE, so lowering the named quantization barely reduces file size. Bartowski recommends its full MXFP4 artifact, but the requested Q3_K_M exists and should not be silently replaced. OpenAI also trained and evaluated the MoE weights with MXFP4. [Quantization publisher](https://huggingface.co/bartowski/openai_gpt-oss-20b-GGUF/blob/e39ba3aa000c47c83dacdc9e1ca2c9dd0808c205/README.md), [OpenAI model card](https://huggingface.co/openai/gpt-oss-20b).

## Native tool compatibility

LM Studio lists both families as supporting tools and reasoning. GPT-OSS uses Harmony; Gemma 4 has its own structured tool syntax and string delimiters. These formats belong inside the inference engine. Ada should continue sending ordinary Chat Completions tools and receiving parsed `tool_calls`. [GPT-OSS in LM Studio](https://lmstudio.ai/models/gpt-oss), [Gemma 4 in LM Studio](https://lmstudio.ai/models/gemma-4), [Google prompt format](https://ai.google.dev/gemma/docs/core/prompt-formatting-gemma4).

Current llama.cpp contains a dedicated Gemma 4 parser and conversion of standard tool-result messages into its template format. This establishes upstream implementation, not proof that any particular bundled LM Studio engine or older embedded template works correctly. [Parser at checked commit](https://github.com/ggml-org/llama.cpp/blob/eec18f5d32099fb15d4ba15003a231bcc72757d5/common/parsers/gemma4.cpp), [Google's current template](https://huggingface.co/google/gemma-4-26B-A4B-it/blob/main/chat_template.jinja).

## Load and qualification plan

Keep the owner's working Qwen selection unchanged during download. After import, run `lms load <exact-model-key> --estimate-only --context-length 32768 --parallel 1` to estimate the actual artifact. Compare partial offload placements against available VRAM. LM Studio documents estimates that include context and vision allocations. [Load documentation](https://lmstudio.ai/docs/cli/local-models/load).

Test one candidate at a time under a separate explicit identifier. Measure peak VRAM, prefill time, decode rate and completed tool tasks. Require valid schema arguments, streamed tool parsing, tool-result continuation, cancellation and a full Ada task before changing the saved route. Use server sampling defaults initially, never Qwen's saved family profile for these models. A successful load alone does not qualify a model for Ada.

## Desktop acquisition

Both requested weight files were acquired on this desktop, and their SHA256 hashes matched the metadata above. Gemma's F16 projector was also acquired and verified against `41cdabd1e8066e983ee6c288eb0117777376223ee0279cadcd67b2295e4d975f`. Files live under the corresponding Bartowski repositories in `%USERPROFILE%\.lmstudio\models`. These observations extend the research-only scope stated at the top.

Installed LM Studio 0.4.25+1 estimated GPT-OSS at 32K context and one inference as 6.73 GiB GPU memory with 40% offload, 5.76 GiB with 30%, and 8.18 GiB with 50%. Estimated total memory was 13.48 GiB. These are load estimates, not measured peaks or inference speed. The saved Ada route was not changed.

Gemma's corresponding estimates were 6.78 GiB GPU memory with 40% offload and 5.21 GiB with 30%, with 16.23 GiB estimated total memory. Both models appeared in `lms ls` after download finalization. The following starting commands load one model at a time. Unload an existing model first; the estimates do not account for another resident model. Use 30% if other applications need more GPU memory.

```powershell
lms load openai_gpt-oss-20b --identifier ada-gptoss20-q3 --context-length 32768 --parallel 1 --gpu 0.4 -y
lms load google_gemma-4-26b-a4b-it --identifier ada-gemma26-q3 --context-length 32768 --parallel 1 --gpu 0.4 -y
```

In Ada, use the corresponding identifier and Server defaults generation profile. Native tool qualification and comparative task measurements remain separate work.
