# OpenRouter tool schema rejection, October 8

The owner reported HTTP 400 for a conversation on `openrouter/free`. The persisted attempt retained the complete request but only a generic provider error. A later attempt for the same saved message had succeeded.

One replay of the captured failed request reproduced HTTP 400. OpenRouter named Liquid as the provider; its nested error reported that the `uniqueItems` JSON Schema keyword was unsupported. The request retained the owner's required tool choice and zero-price admission caps. No proposed operations were executed during replay.

The repair translates only the OpenRouter provider-facing schema. It omits `uniqueItems` recursively from schema positions, preserving properties with that name and literal values. Ada compiles its validators from the original complete schemas, so returned duplicate items remain invalid. Other connectors retain their original wire schemas. This is a generation-schema compatibility change, not a relaxation of operation admission.

The regression failed before the repair and passed afterward. It checks provider payload shape, preservation of a property named `uniqueItems`, unchanged original schemas and rejection of duplicate proposed values. Typecheck and all 32 focused model, instruction and task-prompt tests passed.

The corrected replay returned HTTP 200 from `liquid/lfm-2.5-2.6b:free`, completed with tool-call termination and reported cost zero. This verifies removal of the reproduced HTTP rejection; it does not certify all free providers or the semantic correctness of the returned proposals. Replays were isolated cloud calls and did not run Ada tools or load local models.

The package built from `7124107ba59bd3e987359f7915452e3a4ed4157a` passed the isolated login matrix in 8.35 seconds and was installed after the owner closed the desktop. Authenticated health confirmed that build without runtime failure or maintenance. Preservation checks confirmed all 61 saved inputs, encrypted credentials and local model settings survived. LM Studio was left unchanged.
