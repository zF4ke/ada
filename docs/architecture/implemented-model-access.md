# Model access and accounting

Ada resolves an enabled model route for each attempt. OpenRouter, Codex subscription access, OpenCode and manually loaded local models have different capabilities and account requirements. Catalog discovery does not enable a route or authorize a charged fallback.

## One recorded request

The model service reserves request identity before dispatch and retains incremental output, native tool proposals, continuation, usage and terminal outcome. Incomplete tool arguments are never executable. Transport code does not run Ada tools.

Eligible retries and semantic repairs create recorded attempts with their own usage. Authentication, credit exhaustion, unavailable capabilities and owner cancellation stay distinguishable. Retry progress reports the cause and timing instead of leaving a generic thinking label indefinitely.

Codex uses a task-scoped native inference session. Dynamic tool calls receive the real Ada result in that session. SQLite remains authoritative for operations and restart. Model, tool or authority changes can rebuild the disposable native cache.

## Cost and local execution

The ledger distinguishes observed charge, estimate, unknown cost, pending reconciliation and subscription usage. Billing lookup does not repeat inference or delay a completed answer. Conflicting reports stay visible rather than being summed into a fabricated charge.

Free-only routes cannot silently use paid providers. Helper work inherits the selected route by default; a simple image check is not an automatic reason to choose the most expensive model. Reasoning selection and context capacity belong to the actual route and model.

Local inventory can inspect an already-running owner server. Ada never loads a local model automatically, including tests or qualification. Embeddings use a separate explicitly configured generation and report their own coverage and costs.

Source: [model service](../../apps/server/src/models/service.ts), [Codex route](../../apps/server/src/codex/route.ts), [ADR 0002](../adr/0002-model-calls-and-delegated-execution.md). See [model setup](../guide/models.md).
