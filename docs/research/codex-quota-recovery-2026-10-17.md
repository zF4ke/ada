# Codex reset left tasks and messages blocked

Ada 0.11.7 retained two running-intent tasks as blocked after Codex exhausted its allowance at about 08:15 UTC. Four later owner messages remained pending. Restarting preserved the problem.

At 08:25 UTC, a read-only `account/rateLimits/read` request reported `ordinaryUsageAllowed: true` and primary usage at zero percent. No inference turn ran for that check. The allowance had returned, but Ada had no retry deadline for either task.

## Causes

The native turn reported `codex_usageLimitExceeded`, which Ada marked non-retryable. Later admission failed with the generic `codex_unavailable` code and the exact message "Your Codex allowance is currently exhausted." Startup recovered generic `rate_limited` failures but recognized neither Codex case.

Quota discovery also marked the selected connection unconfigured. The conversation interpreter returned without processing its pending queue. Resuming tasks rediscovered the available connection, but did not wake that interpreter. This explains why restoring task execution alone did not restore messages.

## Live recovery

After verifying the current allowance, both existing tasks received ordinary revision-checked Resume commands through Ada's authenticated local API. One immediately completed several successful model calls. The other remained queued with its retained state.

To wake conversation, the oldest plain pending input was reconstructed in memory and checked against its stored SHA-256 command fingerprint. It was re-delivered with the same command ID through `/v1/input`. Ada's existing idempotency check accepted the duplicate delivery and kicked the interpreter without creating another input. All four pending messages subsequently reached handled status. No private source text or credentials were exported, and no database rows were edited directly.

## Correction in 0.11.8

Explicit Codex allowance failures are retryable. A default 60-second interval rechecks admission; provider-supplied retry delays take precedence. The interval is an availability check, not a claim that the provider's allowance will reset within a minute.

Task quota waits retain a deadline in the continuation and release their worker. The existing persistent timer wakes the task after that deadline, including after restart. Before execution, the normal quota and task authority checks still run. No tool effect is replayed by quota recovery.

Startup recognizes the earlier terminal `codex_usageLimitExceeded` result and the specific legacy `codex_unavailable` quota message. Other unavailable routes, authentication failures, owner questions, Pause, Stop and control holds remain blocked.

A listed, signed-in Codex model remains configured while its allowance is exhausted. It is still reported unavailable for admission. This distinction lets conversation retain a timed retry instead of silently abandoning pending messages. Pre-admission quota errors also enter the conversation retry path, and explicit model refresh wakes the interpreter.

The main conversation now displays the actual provider failure during a message retry or before an unavailable route can start. Task model failures also reach the conversation through a small public failure projection. Private model messages and proposals remain excluded. The task notice clears when work resumes. Ordinary scheduled waits do not become provider errors. Receipt icons are unchanged.

The isolated native conversation fixture checks both error paths, their removal after recovery, and computed typography at 460 and 760 pixels. Screenshots were inspected at both widths. It uses fixture data and preserves the owner's foreground and input.

Regression checks use fake Codex servers and disposable storage. They cover quota admission followed by reset, legacy startup recovery, permanent authentication refusal, conversation admission failure, worker release and a timed quota wait across coordinator restart. The quota tests failed before their corresponding fixes. The separate [source-evidence and screen resource-wait investigation](interpretation-corrections-2026-10-17.md) records the other changes in this patch.
