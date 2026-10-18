# Live task fixtures, 18 October 2026

Three small tasks completed through the real coordinator and Codex GPT-6.1-Sol at low effort on the Windows workstation. Each used a disposable database and task workspace. The owner installation stayed running. No local model was loaded.

| Fixture | Independent result check | Time | Model calls |
| --- | --- | ---: | ---: |
| File deliverable | Saved content exactly `ADA_TASK_29` | 14.695 s | 3 |
| Reusable app | Registered reading list contains exactly Synthetic Book, page 37 | 78.501 s | 14 |
| Native background input | Exact marker and exactly one click in fixture state | 28.294 s | 8 |

The reusable-app task built and verified its manifest, registered the program, performed both requested actions and read authoritative state. Its first registration failed schema validation. Ada corrected the candidate and completed without owner intervention. The report retains that failure rather than counting only successful calls.

The file and toolkit runner's existing deadlines were 180 and 600 seconds. Their values were recorded before these sequential trials. They are completion ceilings, not established representative speed budgets. The background task used a separately recorded 120-second/eight-call budget. Its first trial exhausted the call budget before completion; the second used the image already returned by input and passed. See [background qualification](background-workspace.md).

The [machine-readable report](live-tasks-2026-10-18.json) records final state, call counts, failures, deadlines and source identity for the file and toolkit cases. The runner was built from release commit `be698c542ee9e98999f8568c0dd70f8493ac7822`. Subsequent source changes added qualification scripts and documentation without changing the tested runtime. Subscription token and monetary accounting were unknown.

These are one trial per fixture on one route. They add evidence of useful completion and recovery, but do not establish average reliability, a speedup against another release, every provider or broader hardware acceptance.

Reproduce with `node dist/tests/evaluate-codex-task.cjs --live --model codex/gpt-6.1-sol --effort low`, then add `--toolkit` for the reusable app. These explicit live runs use the configured subscription and preserve disposable reports under `tmp/evaluations`.
