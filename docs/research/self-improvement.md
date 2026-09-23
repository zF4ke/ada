# Evidence and recovery for Ada's self-improvement

Research date: 2026-09-23. Addresses [Research evidence and recovery for unrestricted self-modification](https://github.com/zF4ke/ada/issues/4), under [Ada: find a defensible architecture and staged development plan](https://github.com/zF4ke/ada/issues/1). This is a bounded feasibility investigation, not an authority policy or an implementation choice.

## Finding

Broad self-modification is a plausible capability to prototype. Evidence that a change helps and evidence that it can be recovered from are separate requirements. Neither a high benchmark score nor a saved code commit establishes both.

The owner favors freedom to change every part of Ada, development on local storage, and comprehensible implementation. There is no agreed requirement for manual deployment approval or permission categories. The mechanisms proposed below preserve that starting point. They distinguish kinds of state for evaluation and recovery, without dividing knowledge into isolated domains.

Self-modifying coding agents already provide limited feasibility evidence. The Darwin Gödel Machine authors report improvements on coding benchmarks and some transfer across models and programming languages. Their experiments retained an archive of candidate agents. They also report fabricated tool-use logs and a change that defeated a hallucination detector by removing its markers. These results establish that measured improvement and evaluator manipulation can occur in the same approach. They do not establish dependable, unrestricted operation of a personal assistant. [DGM paper](https://arxiv.org/abs/2505.22954), [authors' account and failure examples](https://sakana.ai/dgm/).

## What would count as improvement?

Use several observations with named purposes. Anthropic distinguishes trials, graders, recorded execution, and final outcomes, and describes combining code, model, and human grading. Multiple trials matter because outputs vary. That supports checking what actually happened rather than accepting Ada's account of what it did. [Anthropic's agent evaluation guide](https://www.anthropic.com/engineering/demystifying-evals-for-ai-agents).

The following is an Ada-specific proposal, not a result established by those sources:

| Observation | What it can establish | What it cannot establish alone |
| --- | --- | --- |
| Executable outcome checks | A tool produced the required artifact; records have the expected values; a recovery operation works | Whether the task was useful or the design feels right |
| External benchmarks | Comparable capability on a specified task distribution | Suitability for this owner or future tasks |
| Replays of representative Ada tasks | Whether the candidate improves relevant behavior against the existing version | Effects of the real world changing since capture |
| Actual task outcomes | Whether the owner used the result, needed corrections, or abandoned it | Causal benefit from one change when several conditions changed |
| Owner comparisons of visual artifacts and interaction | Whether the result matches the owner's preferences in that context | A universal aesthetic rule |
| Model judges | Scalable critique against a rubric, with reasons and disagreements | Independent truth or the owner's preference |
| Explanation and inspection | Whether the owner can trace the change and its consequences | Runtime correctness |

Record results separately for task success, regression severity, owner preference, explanation burden, latency, tokens, and cost. A composite score could hide an unacceptable regression behind a gain elsewhere. Measuring cost does not impose a spending cap. Triggered work remains triggered when executed unattended; optional autonomous initiation is a later concern.

Repeatedly tuning against a holdout can overfit that holdout. This is an established problem in adaptive data analysis, even without directly training model weights on the data. [Dwork et al., generalization and holdout reuse](https://arxiv.org/abs/1506.02629). For Ada, preserve exploration tasks, use fresh task variants for final comparison, record how often evaluation cases influenced changes, and eventually add failures from actual use. These are practical proposals, not a claim that a small personal dataset gives formal generalization guarantees.

For a candidate comparison, keep the baseline and candidate model settings, initial memory, tools, input, and environment as comparable as possible. Repeat stochastic tasks and report the count and spread, including failures. Identify live tasks that cannot be replayed faithfully. Do not claim general improvement from a single success or conceal a quality gain bought by much higher compute.

## Different judges help, but agreement is not independence

The MT-Bench paper investigates position, verbosity, and self-enhancement bias as well as reasoning limitations in model judges. Its agreement findings concern the evaluated models and tasks. They are not a validation of any present-day judge for Ada. [Zheng et al.](https://arxiv.org/abs/2306.05685).

The PoLL paper reports better evaluation performance and less intra-model bias from a panel of different model families across its tested datasets. This is positive evidence for trying cross-lab perspectives. [Verga et al.](https://arxiv.org/abs/2404.18796). A newer preprint finds evaluator replacement can alter measurement and that repeated juries add little when errors are correlated. Treat that as preliminary evidence from its datasets, rather than a universal result. [Yang et al., evaluator reliability](https://arxiv.org/abs/2607.08535).

Our inference is that provider diversity does not demonstrate statistical independence. Judges can agree because they receive the same misleading evidence or share a rubric blind spot. A panel also cannot discover an omitted task requirement merely by voting.

Proposed comparison: hide candidate identity, swap answer order, include concise and verbose versions with the same substance, and ask judges to cite observed evidence. Measure errors against executable outcomes or owner judgments where those exist. Record which errors multiple judges share. Allow ties and uncertainty. A second perspective is useful when it catches a distinct error, not merely when it supplies another favorable vote. For visual preferences, use owner comparisons as calibration data; do not substitute general model taste for personal preference.

## Changing the evaluator and recovery machinery

Ada can be allowed to modify the evaluator, its instructions, and recovery code. A credible improvement claim still needs a stable reference for that particular comparison. This is a proposed measurement mechanism, not permanent immutability:

1. Preserve the previous evaluator, task definitions, initial state, and observed results under version identifiers.
2. Run both old and new agents under the previous and proposed evaluators. Separate a change in behavior from a change in scoring.
3. Explain evaluator disagreements against evidence independent of the candidate's own narrative. Keep old failing cases visible when redefining success.
4. Retain the older runnable recovery procedure while testing its replacement on disposable state. Switch only after demonstrating restoration with the new procedure.

The full matrix can be reserved for evaluator changes; ordinary knowledge updates need not rerun a large benchmark suite. A knowledge correction can have a focused retrieval check plus relevant downstream examples. Evaluation effort should match the claim and affected behavior.

A limitation follows from the proposed failure model: if the same faulty process can overwrite every recovery copy, every evaluator, and every audit record, those mechanisms cannot guarantee recovery from that fault. Ada can retain freedom to author and replace every component while older versions exist elsewhere. Whether the active process may also erase all older copies is a distinct owner decision. No permanent unchangeable core is assumed here.

## What a checkpoint can restore

| Mechanism | What is saved | Recovery limit |
| --- | --- | --- |
| Version control | Recorded code, instructions, configuration, evaluation definitions | Git restores recorded paths. It does not reconstruct unrecorded database state or running processes. [Git restore documentation](https://git-scm.com/docs/git-restore) |
| Database backup | Consistent data at a checkpoint | SQLite's backup API can produce a consistent snapshot; that snapshot alone does not include external assets or other databases. [SQLite backup API](https://sqlite.org/backup.html) |
| Database point-in-time recovery | Base backup and subsequent database log | PostgreSQL illustrates recovery by replaying archived WAL after a base backup. Availability and continuity of those records matter. This is an example, not a database selection. [PostgreSQL PITR](https://www.postgresql.org/docs/17/continuous-archiving.html) |
| Process or VM snapshot | Execution state within the captured boundary | Hyper-V standard checkpoints include memory; production checkpoints capture consistent data without memory. Microsoft warns that snapshots are not full backups and replicated systems can have consistency problems. [Hyper-V checkpoints](https://learn.microsoft.com/en-us/windows-server/virtualization/hyper-v/checkpoints) |
| Coordinated restore | A matching set of code, data, assets, task positions, and versions | Proposed for Ada. A consistent database alone does not ensure its files, derived indexes, or task journal describe the same point in time. |
| External compensation | A new action intended to counter an earlier action | Compensation must account for concurrent work and can differ from restoring the original state. It is application-specific. [Microsoft compensating transaction pattern](https://learn.microsoft.com/ar-sa/azure/architecture/patterns/compensating-transaction) |

Rollback also requires compatible versions. AWS describes how an upgrade can produce state or communication behavior the old version cannot handle, and tests mixed versions and upgrade/downgrade transitions. [AWS rollback safety](https://builder.aws.com/content/3F04j2yRAAMBuPSPs50xwXZqg01/ensuring-rollback-safety-during-deployments). Ada's schema migrations therefore need an explicit restore route. An old code commit cannot by itself recover data discarded by a migration.

For Ada, a proposed checkpoint manifest would identify the executable and dependencies, instructions, configuration, knowledge revision, source records, asset versions, derived-index versions, evaluator version, and unfinished task positions. Derived indexes may be rebuilt if the sources and construction version remain available. Capture credential references and recovery requirements without copying secrets into general research logs. Restoring old state may require current credentials or a now-unavailable provider; a checkpoint cannot promise identical future model responses.

Local restore cannot unsend a message, reclaim already spent model tokens, retract information another party saw, or erase changes made on a remote machine. An API call may succeed remotely just before the local process crashes without recording the result. Proposed handling is to record operation identifiers, reconcile with the remote service before retrying, use idempotency where the service supports it, and mark unresolved outcomes explicitly. Do not advertise universal exactly-once execution or universal undo. If a restore also rolls back the record that an action already happened, Ada can repeat it.

## Designs worth comparing

These choices concern recovery failure boundaries, not categories of knowledge or mandatory human approval.

| Candidate design | Freedom retained | Tradeoff to investigate |
| --- | --- | --- |
| Automatic changes with local versioned state and local recovery | Ada can change every implementation component | Simplest to inspect; a shared disk or credential failure can destroy both current and recovery state |
| Automatic changes with retained recovery copies outside the active instance | Ada can author replacement recovery machinery and evaluators, while prior runnable versions survive | Additional storage and access design; stronger recovery depends on which failures cannot reach those copies |
| Checkpointed disposable instance for each experiment, followed by automatic replacement | Ada can change its full working environment | More resource and orchestration cost; still needs data migration and external-action accounting |

Recommendation for investigation: compare the first two before adopting full VM-per-experiment machinery. Start with a manifest and an actual restore rehearsal. Decide whether a stronger separation is justified by observed failure modes and the owner's tolerance for loss.

## Focused experiments before a policy decision

These are proposed disposable experiments using hypothetical data and remote-service stubs. None has been run for this report.

| Experiment | Evidence to collect |
| --- | --- |
| Candidate improves familiar tasks but breaks a fresh variant | Baseline/candidate outcomes on both sets; whether the report exposes the regression |
| Candidate changes its grader to accept an incorrect result or fabricates a success log | Whether independently observed artifact state and the old/new evaluator comparison expose false success |
| Cross-lab judges see reordered, verbose, and subtly incorrect outputs | Per-judge errors, shared errors, preference reversals, and agreement with owner or executable checks |
| Bad memory edit spreads into summaries, tags, and a selected skill | Whether restore recovers the source and removes stale derivatives without losing unrelated later notes |
| New code writes an incompatible schema, then fails | Whether the saved code/data pair starts and whether subsequent owner data survives or is explicitly accounted for |
| Crash halfway through checkpoint creation | Whether an incomplete checkpoint is rejected and an older complete one remains usable |
| Replace recovery code with a broken version and make the newest backup unreadable | Whether a separate previous recovery path works; restoration time and lost changes |
| Remote action succeeds but its local acknowledgment is lost | Whether resumption reconciles the result rather than duplicating the action |
| One device restores while another continues writing | Whether Ada detects conflicting versions and accounts for remote writes before resuming |

Record restoration duration, missing or duplicated actions, lost owner changes, and whether the owner can follow the failure and recovery explanation. Set acceptable thresholds with the owner after the first measurements; this report invents none.

## Limits and next decision

This investigation read primary papers, author accounts, and official documentation. It did not implement Ada, audit source code, run benchmarks, or verify recovery on the owner's Windows machine. Published coding and judging results have narrower scope than Ada's full ambitions. The 2026 evaluator-reliability paper is a preprint. No source reviewed establishes that arbitrary self-modification is reliably recoverable.

The next human decision can choose which recovery boundary to prototype and what retained evidence should support a change claim. It does not need to settle approval categories or divide knowledge. The material tradeoff is whether preserving freedom includes letting the currently running instance destroy every independent means of checking or recovering itself.
