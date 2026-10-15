# Audit of seven Ada tasks and the corresponding Codex work

Read-only runtime audit on October 15, 2026. The retained snapshot was captured at 22:32:58 UTC. The seven tasks are the last seven owner root tasks by creation time, including the four that were active when the owner requested this review. At the snapshot, four were completed, one had reported a blocked failure and was then stopped by the owner, and two were running. This report does not treat those later status changes as failures.

## Result

There are substantial remaining problems. Unrelated screenshot records interrupt active tasks and replace native Codex sessions. Short-lived recovery results contribute to repeated retrieval. Test-scaffolding discovery and live verification can continue without useful progress. Concurrent owner tasks cannot see each other through coordination unless their goals contain exact peer IDs.

These findings do not establish lost saved data, ignored Stop, or fabricated final completion claims. The inspected tasks preserve several important safeguards, including exact evidence, expected-runtime adoption checks, rebase and explicit reporting of incomplete live checks. Our Codex thread also wastes calls and has made requirement-verification mistakes. It is a comparison source, not a perfect baseline.

## Coverage and counting

| Task | Short ID | Snapshot status | Model operations | Other operations |
| --- | --- | --- | ---: | ---: |
| Keep the expand icon unchanged | `3b15ee62` | Running | 132 | 87 |
| Reset Settings scroll on return | `ef6e664c` | Failed, then owner stopped | 143 | 98 |
| Restore the open task thread after tab switching | `776b9a2b` | Completed | 145 | 100 |
| English and Portuguese spellchecking | `6b9f9ff2` | Running | 186 | 134 |
| Settings navigation and chronological task answers | `f00e9ae7` | Completed | 131 | 111 |
| Compile ideas from Ada's own history | `07ad9dc6` | Completed | 87 | 80 |
| Deliver the Minecraft screenshot in chat | `c365ff77` | Completed | 90 | 68 |

An operation is an Ada journal row. Internal knowledge calls can appear as model proposals without separate operation rows. A model operation is not a dollar charge or an independent owner turn. Several calls lack complete usage accounting. Native subscription input counters and our Codex response counters have different scopes. Raw totals cannot establish comparative cost or efficiency.

The runtime was inspected through read-only SQLite connections. No source implementation, task intent, model route or running application was changed. No inference was invoked. Raw local evidence remains in the ignored `artifacts/audit-last-seven/` directory, rather than being included in this document.

## 1. Unrelated screenshot records interrupt tasks and break native continuity

Across the four recent tasks, 32 review clusters contain 36 inspection calls and 32 selection calls, totaling 68 model responses to inspect and reject screenshot changes as irrelevant. This excludes reviews that correctly recognized another task's completion or a possible runtime change.

The expand task alone has 11 such clusters. Its model proposals explicitly reject Minecraft screenshot metadata, another task's navigation captures and spelling screenshots as unrelated to expand controls. Examples are operation cursors 6499/6501, 6578/6582 and 6868/6871/6874. These are individual image records, not new owner instructions.

There is a concrete continuity consequence. For all 11 expand-task clusters, the recorded provider thread ID changes between the review selection and the next model operation for that same task. For example, cursor 6501 uses `codex:01a14192-0151-7352-b8dc-acd7650a4beb`, while the next expand-task model operation, 6505, uses `codex:01a14192-90e8-7183-b359-6018ec7b1e16`. The exact source IDs and task-filtered provider comparisons are retained in `review-provider-identities.json`. Provider identity changes prove session replacement; they do not by themselves measure cache misses or quantify lost reasoning.

The source explains the behavior. Screen observation exempts its observation source from global interruption, but then commits a derived image asset. Asset commits default to interrupting active tasks. Image imports also publish their source and asset. Pending deliveries require activation review. The native continuity key includes the activation or offer identity, so a new review and its selection can replace the session even when no knowledge was selected.

Relevant source: [screen capture](../../apps/server/src/work/screen.ts), [workspace assets](../../apps/server/src/work/assets.ts), [knowledge store](../../apps/server/src/knowledge/store.ts), [continuity key](../../apps/server/src/codex/continuity-key.ts), [live sessions](../../apps/server/src/codex/live-proposal.ts). The local causal note is `artifacts/audit-last-seven/memory-review-interrupts.md`.

Fix direction: retain screenshot evidence without broadcasting every derived asset as an interruption. Preserve urgent owner corrections, deletion and genuinely relevant changes. Keep the native session when reviewed changes leave effective instructions, tools and selected knowledge unchanged. Verify this with two concurrent tasks, a screenshot source plus derived asset, and actual provider-thread identities.

## 2. Recovered evidence can disappear after the next tool call

The expand task recovered the same failed launch operation, `f22f32dc-ce07-4155-b2f0-8bfbd7ff4637`, four times at model cursors 6856, 6865, 6877 and 6897, from 22:27:11 through 22:30:28. Each requested offset zero. The evidence hash stayed unchanged and the entire result fit in one history slice.

This is more than an inference from repeated reads. Exact recorded model requests establish the following:

| Model operation cursor | Recovered error bodies still included | Omitted recovery receipts |
| ---: | ---: | ---: |
| 6858 | 1 | 0 |
| 6861 | 0 | 1 |
| 6868 | 1 | 1 |
| 6871 | 0 | 2 |
| 6899 | 1 | 3 |

The recovered content is 3,089 characters. It is present, then becomes an `evidence_reference` after another source read, then must be retrieved again. It remains in durable storage. The problem is its short working-context lifetime.

[History projection](../../apps/server/src/work/history-projection.ts) protects recent history groups, but the [context fitter](../../apps/server/src/work/context-projection.ts) can reduce optional results again. [Required-result classification](../../apps/server/src/work/tool-result-context.ts) protects only the latest result group, apart from the self-change contract. A newly inspected memory record or ordinary file can displace the recovered blocker.

Read-only replay: `node artifacts/audit-last-seven/replay-recovered-error.mjs`. It fails the assertion that the unresolved recovered launch error remains available after one unrelated source read. The replay examines recorded requests and makes no model call. The captured output is `recovered-error-red.log`.

Fix direction: preserve a bounded working set of explicitly recovered evidence and unresolved failure summaries across the few steps needed to use them. Preserve exact source references and do not keep every old output indefinitely. Test recovery followed by source inspection, an irrelevant memory review and session reconstruction, not just a single fresh recovery result.

## 3. Reorientation and test setup consume substantial time

The expand task reads unslop through shell commands 30 times. Spellchecking does so 29 times, and task-thread persistence 27 times. The latter reads `test-conversation-ui.mjs` prefixes 17 times. Two of those reads, cursors 6306 and 6325, return identical 19,320-character stdout with `truncated:false`. The implementation was built by 21:38:31, but its test was not written until 22:00:34. Not every intervening call is waste, but the repeated unchanged reads are real.

Two interface conditions contribute:

- Before preparing the expand candidate, Ada searched the supplied development checkout for the current expand controls. That checkout reports version 0.6.2 at cursor 6118. The eventual prepared baseline is the installed 0.9.2 commit `c787396`. Preparation correctly chooses the running source, but first-time inspection is directed to an older working tree. The contract warns that the branch can be older; the trace shows that warning did not prevent roughly ten minutes of unsuccessful exploration.
- [Selected guidance reconstruction](../../apps/server/src/work/task-guidance.ts) recognizes `read_skill`, while the recent tasks read skill files through `run_shell`. Those bodies remain ordinary tool output rather than registered selected guidance. This is a coverage gap in the retention mechanism. It does not prove that every repeated unslop read was caused by context loss.

Test prerequisites also recur. The expand task launches `test-layout.mjs --task-thread` before its packaged executable exists, repeats the failed launch with debug logging, then repeatedly rereads the same launch error and package scripts before starting packaging at 22:32:15. Spellchecking repeatedly adjusts its evaluator's newline, undo and draft-save expectations before obtaining a meaningful candidate pass. Some retries repair real fixture assumptions and are warranted; repeated unchanged inspection is not a substitute for resolving the prerequisite.

Fix direction: expose the running source revision for inspection before evaluator design, give native checks an explicit executable preflight, and route selected skills through the retention-aware reader. Preserve a concise unresolved test prerequisite instead of rediscovering it.

## 4. Related owner tasks cannot see each other through coordination

Settings and task-thread persistence both asked to preserve the other navigation change. Their coordination calls returned only themselves, no peer messages. This is consistent with the [coordination contract](../../apps/server/src/work/delegation.ts), which links owner root tasks only when an exact peer task ID appears in a root goal. The natural-language goals name the related behavior, not IDs.

Settings cursors 5960, 6105, 6194 and 6226, and task-thread cursors 6000 and 6603, show the self-only result. This is a visibility gap, not evidence that Ada ignored peer information it had received.

The runtime safeguards prevented a demonstrated overwrite. The task-thread task detected Settings' adopted runtime, rebased at cursor 6634, reran meaningful baseline/candidate checks and adopted against the observed current reference at 6772.

Fix direction: let the trusted coordinator establish explicit peer links when creating related owner work on the same application. Preserve the existing revision, authority and expected-runtime checks. Do not rely on models guessing opaque task IDs or expose all unrelated work indiscriminately.

## 5. Live verification can continue without new evidence

The Settings candidate passed its scroll regression at 21:41:13 and was adopted at 21:48:43. Its live-verification tail made 19 screen observations, five window inventories and four owner prompts, without executing the intended scroll interaction.

The clearest unnecessary retry is at 22:11:40, 22:12:04 and 22:12:30. All three return `An input button or modifier is held. Wait for the owner.` The latter two have no intervening owner answer. The input guard correctly prevented action. Ada eventually asked for released input, rather than doing so after the first refusal.

Earlier owner answers did authorize renewed attempts, including trying the right monitor. After the 22:28:19 answer, “bro just let go,” the task made no more screen calls. At 22:29:35 it called finish_task with outcome blocked, which appeared as Failed in the UI. The owner then explicitly stopped it at 22:30:15. The failure report disclosed the blocked live interaction; it was not an automatic successful stop. There is no evidence of ignored Stop or a false claim that the live test passed.

The owner's feedback during this audit makes the intended behavior explicit: verification should not require interrupting normal PC use or focusing Ada. Prefer isolated background checks. A secondary-monitor test window is useful only when it does not take input focus or move the shared pointer. A second monitor does not provide separate keyboard/mouse ownership. Defer checks that genuinely need those resources until the owner is available.

Fix direction: after a refusal that requires an external state change, wait for that change rather than spend model turns repeating the same observation. Bound the live qualification attempt and report the already verified result with the remaining limitation. Rechecking after an actual owner response remains appropriate.

## Older completed tasks and evidence that improved

The three older tasks contain repeated image-adapter failures and evaluator setup friction. Sol and Luna image inspections fail in both the Minecraft and later Settings task with the same unsupported-item error. Minecraft recovers through Astra; the later task does not reuse that route and honestly reports the missing visual review. Four failed Codex image calls report 99,591 accumulated input tokens and 2,874 output tokens, with subscription accounting and no known dollar cost. These are historical observations, not proof that the current installed adapter still fails.

Minecraft's baseline evaluator initially fails because its new test script is missing, then rejects a modified baseline. Candidate checks and the live image observation succeed, but no repaired behavior-level baseline comparison appears before qualification. The later Settings task repeats the setup trap and repairs it into a valid red/green comparison. This deserves qualification review, while preserving the distinction between a baseline setup failure and an expected regression failure.

The ideas task spent substantial time inspecting external coding histories before the owner clarified “just Ada.” That exclusion was not explicit in the initial request, so this is an expensive scope assumption rather than disobedience. The task corrected its sources, reviewed all 107 retained owner messages and replaced the file with an Ada-only list. No external-only contamination was established in the delivered file.

The detailed local evidence note is `artifacts/audit-last-seven/completed-three.md`. Historical failures should be reproduced on the current adapter before being treated as current defects.

## Comparison with this Codex thread

The same root thread's visible requests, tool calls, outputs, usage records and compaction boundaries were reviewed. Private reasoning bodies were excluded. The local source is the rollout for `01a0ffce-5d0f-7792-b77a-bc87a631f974`; exact line ranges and count definitions are in `artifacts/audit-last-seven/codex-comparison.md`.

Our thread also wastes work. During one installer compression interval, 12:25:32–12:29:16, it uses 22 model responses largely polling the same process. The input is 99.74% cached, but the turns still add little information. Two native test launches miss required environment variables. One release replaces the owner's installation three times before finalization. Earlier checks also accepted generic executable artwork and project-specific text in a reusable skill; both misses were acknowledged and corrected.

There are useful differences. The inspected Codex thread retains a continuous native session across ordinary tool calls, carries owner corrections forward and visibly continues after compaction without restarting implementation. Final installed-commit, data-preservation and remote-release claims have supporting outputs. Its broader work windows show 98.42% and 99.12% cached input, but Ada's incomplete cache accounting prevents a corresponding cost comparison.

The meaningful target is fewer irrelevant interruptions, stable continuity and enough retained evidence to finish a decision. It is not copying this thread's polling pattern or treating its raw token count as a quality target.

## What this audit does not establish

- No permanent loss of saved inputs, task results or knowledge was found.
- No repeated execution of the same admitted write was established. Repeated reads and verification attempts are the demonstrated loops.
- Final summaries in the three older completed tasks accurately distinguish candidate tests from uncompleted live checks.
- Rebase, owner Stop, exact source/hash checks and retained evidence worked in inspected examples.
- Running tasks are partial traces. This snapshot does not predict their final outcomes.
- No claim about dollar cost, all model behavior, or every source requirement follows from this sample.

The first repairs should address screenshot-driven review/session churn and recovered-evidence lifetime. Then improve peer-task linking and verification prerequisites. Those changes address mechanisms observed in the trace; adding more generic instructions to “be efficient” would not.

## Follow-up tracking

- [#65: Passive screenshot interruption and native continuity](https://github.com/zF4ke/ada/issues/65).
- [#66: Recovered blocker evidence lifetime](https://github.com/zF4ke/ada/issues/66).
- [#67: Related owner-task coordination](https://github.com/zF4ke/ada/issues/67).
- [#68: Non-disruptive, bounded live verification](https://github.com/zF4ke/ada/issues/68).

These issues record findings and acceptance cases. The original audit preceded implementation. The subsequent repair pass addresses #65 through #70, including the storage failure discovered while monitoring unfinished tasks. See [Storage growth and cleanup](storage-growth-2026-10-16.md) for measurements and preservation checks.
