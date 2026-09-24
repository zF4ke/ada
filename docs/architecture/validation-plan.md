# Validation and long-history simulations

This is the implementation validation contract. Planning checks already performed are listed separately at the end. No passing document review substitutes for runtime behavior or the owner's UI judgment.

## Test interfaces

Exercise the highest useful interface: submit a conversation/task command, observe events and artifacts, and inspect permitted retained state. Use the actual transaction and memory logic. Replace only variable external interfaces such as models, tools, clock, and remote endpoints. Module-level tests are justified for invariants that cannot be diagnosed well through the whole application, such as source revision integrity and streaming frame parsing.

The deterministic environment uses an isolated database, managed asset directory, virtual clock, injected faults, and tool doubles with separately observable external state. The expected world lives outside Ada's memory. Model-in-the-loop runs use the same scenario structure but real configured models. Windows integration runs use packaged application builds and real native windows/input. Playwright renderer coverage does not establish native-window correctness.

## Scenario format

Each versioned scenario declares initial sources and revisions, task/application state, ordered input events, virtual time, delayed feedback, injected failures, expected observable consequences, and prohibited outcomes. Every generated record carries a synthetic-run identity. Generated variants are checked against the authored oracle; the model being evaluated does not write its own answer key.

The runner records code/config/model/index/evaluator versions, initial state hash, seed for deterministic generation, actual event schedule, tool effects, retained observations, selected evidence, final artifacts, cost, and timing. Provider randomness and live world changes are not controlled by a local seed. Preserve enough trace to minimize a failure, while keeping private provider reasoning out of diagnostic promises.

## Required families

| Family | Short discriminating case | Longer pressure |
| --- | --- | --- |
| Receipt and routing | Resend one command after lost acknowledgment; mixed note/request/correction | Thousands of retries, varied conversation targets, idle and busy tasks |
| Evidence and context | Rare explicit instruction competes with popular unrelated material | Growing corpus, ambiguous names, duplicates, old exports arriving late |
| Learning and scope | Late feedback supports one choice and challenges another | Many overlapping abilities, changing preferences, repeated consolidation |
| Correction freshness | A newly relevant preference has no dependency in an active task | Updates arrive at every stage of retrieval, model call, dispatch, observation |
| Stop and effects | Effect succeeds externally just before a crash | Repeated crashes, late results, stopped descendants, orphan processes |
| Index lifecycle | Deletion or changed embedding generation during retrieval | Partial builds, stale coverage, exact-versus-accelerated neighbor comparison |
| Restore | Snapshot predates stop, deletion, and completed external action | Repeated self-changes, schema evolution, newer owner inputs |
| Capability creation | Build missing tool, validate it, resume original task | Failures, resource conflicts, tool-version changes, independent concurrent tasks |
| Interface | Type and select while expanding, reverse motion, hide/reopen | Long summon/dismiss soak, streaming output, mixed DPI, sleep/resume |
| Attention and personality | Quiet capture, tentative thought, meaningful disagreement | Routine events mixed with rare blockers, contradictory inferred preferences |

## Length, cost, and stopping

Use short inspectable cases to establish expected behavior, then selected histories of roughly 100, 1,000, and 10,000 events. Scale further only when the question requires it. These sizes describe experiment workloads, not acceptance thresholds or a substitute for diverse cases. Use deterministic doubles for broad schedules, and spend real model calls on the sequences that exercise interpretation and adaptation.

Each run has an explicit scenario completion or failure condition and a stall detector. Do not spend indefinitely on a self-generated loop. Record resource limits used by the experiment separately from Ada's production policy; a bounded experiment does not impose a spending cap on owner-triggered work. No paid run starts without an available authorized account and the scope of work covering those calls.

## Comparison and acceptance

Compare baseline and candidate with the same sources, task distribution, acting model, initial state, and tool behavior where possible. Retrieval ablations compare candidate evidence as well as final answers. Report every critical case, not just aggregate scores. Repeat stochastic cases and report count, spread, confidence intervals where meaningful, and failures. Pre-register the comparison's criteria before inspecting results; changing criteria is a versioned decision with its own rationale.

Mechanical requirements have zero tolerated violations in the authored acceptance suite: duplicate committed tasks from one command, stale continuation after a committed stop, cross-task activation use, missing required provenance references, deleted-content resurrection, blind replay of uncertain external effects, and silent acknowledged-input loss within the tested failure model. This is a release condition for the tests, not a guarantee against all possible failures.

Semantic acceptance requires correct behavior on every named critical example in the reviewed suite across the planned repetitions, plus a candid result distribution on diverse fresh variants. A critical failure requires diagnosis and a design/implementation correction or an explicit limitation that does not contradict the product promise. Do not hide rare instruction failures behind better average answer quality. No numerical model-quality threshold is invented before a baseline exists; record the baseline, choose target changes before the next comparison, and keep previous results.

Latency and motion budgets derive from measured hardware/refresh rate and representative workloads. Record them before the candidate comparison. Required UI correctness includes no lost/duplicated input, no accidental focus theft, no invisible input interception, no accumulating stale animations, and usable restored state. The owner judges feel and visual preference in the actual product. A faster or cheaper design is not automatically an improvement if the requested behavior degrades.

Use direct state checks and observed artifacts for objective claims. Blind model critique can find suspicious outputs but cannot declare the owner's preferences or independent truth. A second lab's agreement is not independent evidence by itself. Hold fresh variants apart from cases repeatedly used to tune behavior, and rotate them as they become training material for development.

## Failure handling and evolution

Classify failures by capture, interpretation, retrieval, selection, application, tool execution, persistence, or evaluation. Keep causal attribution uncertain where evidence cannot distinguish them. Reduce a failing history to a minimal reproducing sequence, add it as a regression, and retain the original long trace to check whether the reduced case missed interactions.

For self-change, compare proposed benefits and possible regressions through the affected behavior. Evaluator changes compare old/new criteria against the same observed artifacts. Provisional adoption preserves uncertainty, current compatible data, and a restore point. Do not roll back unrelated knowledge merely because a code change failed. Changes to the agreed vision require owner consultation; routine evidence-driven mechanism changes do not.

## Planning evidence already available

- Architecture PDF revision 2 compiled and its 17 pages were rendered and visually reviewed, including the changed provider, lifecycle, selected-method, and source pages at full size. This establishes document quality only.
- The SQL artifact loaded on local SQLite 3.53.4 and passed 14 focused integrity checks. It does not implement the application transactions.
- The selected storage stack loaded on Windows and passed compatibility, FTS5, filtered exact semantic query, rollback, foreign-key, and backup/reopen probes. No corpus-scale or recovery benchmark was run.
- Model/provider routes were investigated through official docs and local read-only CLI help. No authenticated model call, paid embedding call, or subscription integration was tested.
- Affordable access was checked against public model/provider catalogs and Sophia's direct Zen source. Verify free-only admission, provider price changes, quota exhaustion, no-tools/tool continuation, and absence of paid fallback. Codex integration requires effective built-in/tool mediation tests; dynamic tool support alone is insufficient.
- Windows motion candidates have source/documentation support and a concrete comparison plan. No claim of smooth implemented motion has been made.
