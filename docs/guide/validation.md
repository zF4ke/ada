# Verification and remaining limits

[Guide index](../../README.md) · [GitHub acceptance](https://github.com/zF4ke/ada/issues/34)

This is a development build. Implementation and test coverage do not establish every original acceptance condition. Last verification recorded here: 30 September 2026.

## Version 0.6.0

- Typecheck and build pass. The complete runtime suite passed 325 tests before the additional HTTP sync test; that test also passed.
- Paired independent server fixtures verify attachment transfer, offline catch-up, restart, pause, authentication, and duplicate replay. Revision tests cover concurrent edits, resolution, retained history, and deletion markers.
- The HTTP integration check pairs two running server runtimes, proxies an authenticated client health request, and propagates source erasure and file removal to the other replica.
- Native Electron checks verify the manager's real server connection, navigation, settings controls, knowledge view, and layout at 740 pixels wide. README captures use example data.
- Setup checks verify replacement, retained owner data, active self-change release preservation, older server shutdown errors, and eventual cleanup of locked backup files.
- GPT-6.1-Sol has exact model routing coverage. Its availability still comes from the user's subscription catalog.

Cross-PC laptop installation and pairing still require running Setup on that PC. Loopback fixtures exercise the sync protocol; they do not replace testing the final pair on the user's network. Knowledge snapshots currently transfer in full after a change, and both servers must overlap online. Tasks, credentials, checkpoints, and self-change releases stay local.

## Earlier verification

| Area | Evidence |
| --- | --- |
| Runtime invariants | TypeScript and the build pass. The current run passed 280 tests with concurrency 4 and the Windows foreground input test excluded. That test could not acquire a safe foreground target on this PC in the prior run. The task outcome and source checkout changes then passed 25 focused tests. |
| Subscription choices | Live Sol and Luna structured response checks passed; exact selection, model availability and rejection of provider substitution have protocol coverage |
| OpenCode CLI | The genuine 1.18.32 client completed a live free Muse Spark request at reported $0 and produced one validated Ada tool proposal; an unwanted answer preamble shows exact text is not guaranteed |
| Conversation and learning | Ten live GPT-6-Astra cases pass with 1,000 retained distractors; a separate two-task ambiguity case also passes |
| Context selection | Retained acting-model versus separate-assembler comparison; acting-model selection kept as default |
| Long histories | Seeded receipts, corrections, feedback, consolidation, deletion/restore, toolkit activity and repeated self-change runs retained |
| Full engine change | Actual package handoff, cold start, later note and reverse schema migration pass with and without an open Electron desktop |
| Native images | GPT-6-Astra identified the authored PNG label and shape counts through native attachments |
| Toolkit development | Live child-built reading-list app was used and verified by its parent task |
| Packaged UI | Earlier desktop smoke covers drafts, file path drop, focus hiding, pinning, recorded shortcuts, and message dismissal. The focused packaged check moved Ada and its rail across two adjacent displays and checked the temporary white reply tint and subdued composer scrollbar. The current installer test passed replacement, legacy server, and locked backup cleanup. The full desktop shortcut test stopped before the task badge checks because the installed Ada session already owned Alt+Space. The broader layout script has not completed. |
| Earlier packaged smoke | Native loading, capture, draft reload, dismissal, relaunch, detached server, server crash recovery, task Stop/Continue and renderer isolation passed on a prior build |
| Accessibility | 13 axe A/AA state scans report no violations after markup fixes; dropdown background focus checked directly |
| Repeated UI transitions | 100 model-panel cycles preserve drafts/focus, report no overflow and retain two native windows; DOM count stays 71 |
| Controlled faults | Commit/dispatch/observation/backup failures, uncertain effects, child-process cleanup, restore after Stop/deletion and lossy schema reversal are tested |

The UI-cycle run used a 1440x900 logical display at 200% scaling and 120 Hz. Its 24.819-second total is an observation, not a compositor benchmark or an accepted latency target. Model runs are stochastic; seeds identify fixture variants, not deterministic provider output.

The final desktop smoke first exposed an outdated test assertion expecting seven logos in total. The picker has seven model rows plus the provider connection. The test now verifies a loaded maker logo in every row and a loaded provider logo separately; the complete rerun passed. This was a test expectation correction, not a removed assertion or a product rendering change. See the [review record](review.md) for the independently reviewed scope.

The subsequent Sol/Luna update expands the picker to nine model rows. The updated packaged smoke checks all three subscription names and each row's loaded maker logo. A previous layout rerun exposed a test race at the floating application's pin control: its state changes after native IPC resolves. The assertion now waits for that result and also checks the actual native `isAlwaysOnTop` state. That earlier packaged layout rerun passed.

The documentation has 13 native draw.io canvases and a designed PDF manual. Diagram exports were visually inspected; local links, source references and connector identities were checked. These checks do not substitute for the owner's assessment of usefulness.

## Still open

- **Zen eligibility:** the tested free Muse Spark endpoint returns 403 / FreeTierError. A protocol implementation is not proof of permission or working access. The historical Sophia setup has not established a currently working direct Ada route.
- **CLI execution boundary:** the free OpenCode CLI route works for inference and Ada tool proposals, but its built-in tools can run before Ada receives their events. The route remains experimental. See [ADR 0003](../adr/0003-opencode-cli-is-an-experimental-model-route.md).
- **Live OpenRouter account tests:** configuration and protocol fixtures are complete, but live inference/tool continuation/paid embedding verification is not established in the verification environment.
- **Windows hardware matrix:** mixed-DPI/multiple monitors, hardware sleep/resume, IME behavior and extended native resource soak are not certified by renderer checks or this single display.
- **Motion comparison and budgets:** the current native bounds spring works in the tested cases. A fixed shaped-host alternative has not won a measured A/B comparison; it also loses native rounded corners. Representative performance budgets still need a frozen baseline.
- **Human accessibility and visual approval:** axe cannot resolve all gradients/acrylic contrast. Opaque fallback scans retain unresolved gradient nodes. Screen-reader use and the owner's judgment of feel remain separate acceptance work.
- **Owner deployment:** the running legacy owner process was not replaced. The separate verification package contains the tested changes. Do not infer that the existing desktop already runs them.

These conditions remain visible in [open issues](https://github.com/zF4ke/ada/issues). They must not be converted to passes merely to close the project.

## Reading evidence

`tmp/` contains local traces and screenshots and is not source-controlled. Reproducible fixtures and runners are checked in. Important retained runs include:

- The 27 September `node --test --test-concurrency=4 dist/tests/*.test.cjs` run passed 274 of 275 tests. The failed Windows input test rejected interaction while a button or modifier appeared held. Its isolated rerun rejected interaction because no capturable foreground window was available. The 104 focused retry tests passed separately. Older retained logs in `tmp/` show their own earlier counts.
- The later `node --test --test-concurrency=4 --test-skip-pattern="Windows screen capture, coordinate click" dist/tests/*.test.cjs` run passed 278 tests. It includes automatic re-interpretation after a task revision changes and task completion notification state checks.
- The subsequent run with the same foreground input test excluded passed 280 tests. After requiring an explicit task outcome from `finish_task`, 25 focused coordinator, source checkout, and task attention tests passed.
- `tmp/evaluations/codex-model-choices.json`: successful Sol and Luna requests with subscription accounting and exact route identities.
- `tmp/simulations/cd3ca5a1-55c1-44c9-bde5-8a523d1570e7`: ten live cases.
- `tmp/simulations/8ba6a9e3-b219-431b-ae36-b4fedaecfe1d`: ambiguous control across two tasks.
- `tmp/context-comparisons/e8f82cf1-8437-4425-bda7-739fb2716ede`: context-selection comparison.
- `tmp/desktop/accessibility.json` and `soak.json`: tested UI states, unresolved checks and cycle samples.
- `tmp/evaluations/vision-3dca33c6-cb84-4a81-aeb4-8190ca81b31b.json`: native-vision evidence.

Research notes explain [schema recovery](../research/schema-change-recovery.md), [Codex integration](../research/codex-implementation.md), [context selection](../research/context-selection-comparison.md), and [Windows geometry](../research/windows-geometry-comparison.md). Earlier failed runs remain part of the record.

## Desktop follow-up, 0.4.15

Typecheck passed. The packaged `test-layout.mjs --ui-sizing` check covered model-load retry, dismissal before window shrink, screen-picker auto-growth, manual resizing to the window bottom, and asset reveal with missing-file rejection. The screenshot is `tmp/desktop/screen-picker-resize.png`.

The 45-test coordinator, continuity, self-change and task-attention run passed. Added checks cover waiting for an owner answer and bounded memory summaries with separate detail reads. Two focused checks then verified candidate Git history and owner-question notifications. These are fixture checks, not a live-model guarantee that every blocker will produce a useful question.

## Task question forms, 0.4.16

Typecheck passed. The packaged `test-layout.mjs --questions` check covered text answers, radio-button keyboard selection, checkboxes, no default selection, disabled empty submission, and direct answer delivery. Screenshots are in `tmp/desktop/question-{text,single,multiple}.png`.

The initial coordinator, work and task-attention run passed all 43 tests. Seven final question checks passed, covering queued-answer reload, direct continuation, choice validation, idempotent answers and paused questions. Question answers preserve the original task goal and working messages. They do not require a conversation interpretation call.
