# Computer-use latency after the 0.11.2 install

The owner reported a task taking ten minutes instead of one or two. The matching completed run opened Paint, drew a house and checked the result. It ran from 03:43:18 to 03:53:21 UTC on 17 October. The installation was verified as 0.11.2. This is newer evidence than the long monitoring run in the [earlier investigation](computer-use-efficiency-2026-10-17.md).

## What the trace establishes

The database was opened read-only with `query_only=ON`. Requests, images and account content are not included here.

| Recorded work | Count | Time |
| --- | ---: | ---: |
| Entire completed task | 1 | 602.548 seconds |
| Model operations | 37 | 119.458 seconds |
| Screen capture, window inventory and input | 27 | 10.264 seconds |
| All admitted operations, including dispatch queues | 72 | 132.929 seconds |
| Time outside those recorded operation intervals | | 469.619 seconds |

The operation intervals in this task are sequential. The last figure includes preparation, scheduling and other work outside adapter intervals; it is not all attributed to one cause. There were no owner-question or timer-wait operations in this completed run.

The first screen capture began about 168 seconds after task creation. The first accepted input began about 261 seconds after creation. Most model-to-tool gaps were around 2.4 seconds, and tool-to-model gaps around 5.4 seconds. Five larger gaps were about 38 to 41 seconds and approximately two minutes apart.

The two-minute pattern matches candidate housekeeping's configured interval. That correlation does not prove the cause of each historical pause. A separate regression below reproduces the mechanism by which unrelated housekeeping can block an ordinary task.

## Confirmed waste and candidate fixes

On the retained installation, a full task snapshot serialized to 102,616,351 bytes. The scheduling projection was 37,184 bytes. A worker round trip for the full snapshot took 719 ms, including 480 ms inside the worker. A single task read took 5 ms. These are individual read-only observations, not a statistical latency distribution.

Two routine paths loaded every task continuation:

- Coordinator housekeeping requested a full snapshot before the cleanup service could check its own interval. It needed task lifecycle fields, not model messages.
- Conversation follow-through requested a full snapshot whenever task progress changed, even when no completed task needed a reply. It then discarded ineligible tasks.

The patch uses a lifecycle-only maintenance query and selects reply candidates from task and handling metadata before loading their histories. Only the selected task and its bounded set of children are materialized for a reply. Canonical histories remain available through the existing history APIs.

Candidate cleanup also shared one running promise across tasks. An ordinary task with no change candidates could wait for unrelated cleanup before inference. It now checks whether its own change workspace exists before joining that queue. Tasks with candidates retain the existing generation, revision, process-release, path and draft checks.

Three regressions failed before these changes and pass afterward. They exercise the real coordinator callback, reply-readiness path and cleanup queue. The cleanup regression holds unrelated maintenance at an authorization gate and verifies that a task without candidates can proceed without releasing that gate.

## Controlled loop benchmark

Run after building, on a disposable private desktop:

```powershell
node scripts/native-background-check.mjs scripts/benchmark-work-loop.mjs
node scripts/native-background-check.mjs scripts/benchmark-work-loop.mjs --reverse
```

The [runner](../../scripts/benchmark-work-loop.mjs) compiles the old affected modules from commit `317d621dd401eb0be6ccd57c788706a57560960b` and the current candidate. Each run creates its own synthetic database with 96 MiB of stopped-task history. The real persistence worker, coordinator, local file tools and follow-through loop execute eight local reads and finish. Both versions make nine immediate fake model calls. No model, native input or live account is used.

| Order | Baseline | Candidate | Baseline/candidate |
| --- | ---: | ---: | ---: |
| Baseline first | 32.883 s | 3.228 s | 10.2 |
| Candidate first | 25.495 s | 2.643 s | 9.6 |

The baseline made 29 full-snapshot worker requests during each workload. The candidate made none; it requested maintenance metadata instead. This benchmark measures loop overhead with a history-heavy synthetic workload. It does not establish a tenfold live task speedup. The Paint task has not been rerun on an installed candidate, and its 469.619 seconds of uninstrumented intervals cannot be retrospectively assigned to these fixes alone.

## How to approach a one-to-two-minute target

Removing avoidable loop work comes first. Capture and input account for only about ten seconds in the Paint trace, so making the mouse helper twice as fast would save about five seconds there. Thirty-seven model operations already cost about two minutes. A one-minute result therefore also needs fewer decisions, rather than just faster native calls.

1. **Return a fresh frame with an action result.** Today an accepted `screen_act` consumes its observation and asks the model to request another `screen_observe`. An action followed by a bounded capture can return the next image and observation together. Preserve the accepted-action receipt if capture fails, never replay the input to recover a screenshot, and keep fresh-target and focus checks. Measure model calls and verified outcomes against the existing two-call loop. This is proposed work, not part of this patch.
2. **Reduce routine startup decisions.** The Paint run spent almost three minutes before its first capture. Inspect tool discovery, skill lookup and application launch preparation separately. Prefer an already-known launch route and discover the needed tool group once. Avoid adding a new model turn merely to narrate preparation. Do not infer success from a process launch.
3. **Use structured controls where they fit.** Ada already has managed-browser targets and optional accessibility observations. Prefer those over guessing browser coordinates. Native semantic actions would need their own supported interface and qualification. Paint's canvas still needs visual coordinates; a general solution must keep that fallback.
4. **Bundle operations that form one stable gesture.** Text entry and dragging already bundle multiple input events. A canvas path or another bounded gesture may remove repeated decisions. Arbitrary clicks across changing screens must not become a blind input batch. Independent read-only preparation can run concurrently; shared-desktop input still needs serialization.
5. **Keep large histories out of the active state.** The stopped monitoring task demonstrates that task continuations can retain very large message arrays. An append-only message history with a bounded continuation reference could reduce further read/write amplification. That is a storage and recovery change requiring restart, cancellation and exact-effect replay tests, not a quick truncation of retained evidence.
6. **Record phase timings.** Track context preparation, persistence queue/service time, cleanup waits, provider calls, capture, input and verification separately. Retain aggregate durations without logging owner text or image content. This would replace the remaining unattributed intervals with evidence.

For the next live qualification, repeat the same Paint drawing with an explicit outcome check and record creation-to-first-frame, creation-to-first-accepted-input, total time, model-call count, refusals and retries. Compare the same model and reasoning settings first. A target is a verified drawing within two minutes, not a claim that accepted input completed it.

The [independent-input study](independent-input-workspaces-2026-10-17.md) addresses coexistence with the owner. A hidden desktop or VM does not itself remove the measured scheduler overhead.

## Limits

The running Ada was not stopped or changed. No owner application was controlled for these measurements. No local model was loaded and no live inference or account messaging was used. Timings are observations from this PC and two controlled benchmark orders. End-to-end owner-task performance still needs qualification after an approved update.
