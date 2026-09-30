# Model access

Conversation interpretation, task execution, image inspection and context selection use Ada's model service. Routes can use an OpenRouter account, the local Codex subscription integration, or the installed OpenCode CLI. Each route has its own capability and eligibility checks. Selecting a paid route does not authorize a paid fallback from another route.

The picker refreshes missing catalog information before selection. Prices and benchmark scores retain their source and observation time. A missing score means no score was supplied. Provider scores do not establish performance on the owner's task. Secrets remain in the server host's Windows DPAPI store; knowledge sync does not copy them.

## Requests and retries

The SQLite worker reserves each request identity before dispatch. Duplicate delivery returns the existing attempt; changed input under the same identity fails. The transport preserves incremental text, tool proposals, provider continuation, usage and distinct terminal outcomes. It does not execute Ada's tools.

Ada validates proposed tools before admitting operations. Missing or malformed proposals produce a recorded correction attempt. Transient connection failures retry through the conversation or task loop. Authentication, access and owner Stop remain distinct from retryable failures. Changing the selected model affects subsequent conversation calls and newly started tasks; an existing task retains its recorded model.

The OpenCode CLI can execute some built-in tools inside its own client. Its current permission-free route checks tool events after dispatch. That check cannot prevent an already executed effect. Issue #37 tracks the remaining boundary work.

## Cost reconciliation

Output completion does not wait for billing metadata. An OpenRouter attempt with a generation identity queues a durable metadata lookup. The service uses the [generation endpoint](https://openrouter.ai/docs/api-reference/generations/get-generation) without repeating inference. Missing or delayed accounting retries with backoff. Provider rate limits and Retry-After persist across restart.

Accounting retains the original stream observation and each distinct later report. Confirmed zero, confirmed charge, pending lookup, unknown cost, subscription and unsupported CLI accounting remain separate. Conflicting monetary reports retain both observations, mark cost for review and stop automatic reconciliation. They never become a summed or inferred charge. Costs shows the recorded reports with paging.

Restart repairs attempts interrupted before terminal bookkeeping and resumes eligible pending lookups. It does not replay an old model request solely to obtain its cost.

## Embeddings

Semantic memory search is optional and initially disabled. Its generation fixes the model and dimensions. Responses must contain every unique input index and finite vectors of that size. Index commits validate exact source revisions and input hashes. Coverage and embedding costs remain separate from conversation and task calls.

## Evidence

Fixtures cover UTF-8/SSE fragmentation, malformed tools, provider continuation, route admission, retry identity, interrupted recovery, accounting conflicts and rate limits, embedding validation and actual Windows DPAPI round trips. A fixture pass does not prove semantic answer quality or every provider's current behavior. Fresh live model checks and Windows acceptance remain separate release evidence.
