# Validation and long histories

Test the actual result at the highest useful boundary. A model saying it succeeded, a command exiting successfully or a build passing is not enough to establish the requested behavior.

## Three kinds of evidence

| Check | What it establishes |
| --- | --- |
| Deterministic fixtures | Transaction, protocol, control and recovery behavior under authored faults |
| Native packaged checks | The shipped desktop's layout, focus, window and input behavior on the tested host |
| Explicit live model runs | Behavior and cost of that selected route on those cases |

Use disposable databases, files and targets. Fake servers cover local-model protocols. Never load a real local model automatically for a test. Account-dependent checks require an available authorized route and retain actual usage.

## Critical scenarios

Cover lost receipts, duplicated delivery, mixed conversation, changed evidence during dispatch, Stop races, uncertain effects, child waits, partial imports, stale indexes, deletion and restore. Long histories add rare instructions, repeated summaries, old related evidence and delayed feedback.

UI checks cover empty, populated, long-text, loading and failure states. Resize the real window, inspect rendered bounds and screenshots, and check keyboard access and reduced motion. Native input tests must verify the intended disposable target before sending input.

## Quality and efficiency

An independent expected result lives outside Ada's memory. Preserve the original failed run before changing timeouts or criteria. Compare the same task, model and evidence where practical, and retain critical failures alongside averages.

Measure useful outcomes, calls, latency and cost separately. Faster execution is not an improvement if it loses a required source, repeats an effect or claims unsupported success. A single live pass does not qualify every provider or workload.

## Release evidence

Record the code, prompt, schema and runtime identities actually checked. Reproduce a defect with a focused regression, then run checks appropriate to the changed behavior. Broaden testing when new failures or uncertainty justify it.

No duplicate committed work, stale continuation after Stop, deleted-content resurrection or blind replay of uncertain effects is acceptable in the authored mechanical suite. That test condition is not a claim of universal correctness.

See the current [verification guide](../guide/validation.md), [quality expectations](../quality.md) and [conversation evaluation](conversation-evaluation.md). Research reports preserve experiments and their limitations without becoming a historical checklist in the product guide.
