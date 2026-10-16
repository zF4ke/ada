# Computer-use latency diagnosis

Date: 2026-10-16. Retained installed-Ada traces show three separate costs: waiting for a launched application to exit, extra image-inspection model calls, and failed foreground activation. The source candidate addresses those paths. Installed Ada remains running unchanged; there is no measured end-to-end speed improvement on the owner's desktop yet.

## Measured installed behavior

The investigation read retained tasks and operation timings without executing their actions. Times below are elapsed operation durations, rounded where shown. Task content and Discord messages are omitted.

| Task | Retained measurements | Implication |
| --- | --- | --- |
| Song replay `95c63a30-8148-4b5a-8811-4ba74eb2fd30` | Seven task-model calls took 46.6 seconds. Four shell calls took 182.9 seconds in total. One `Start-Process` VLC launch took 171.7 seconds. | The shell runner's Windows job waited for the launched descendant's lifetime, so playback could occur while Ada still waited for the operation to return. |
| Discord task `a5553239-7640-4960-84a9-dfeafc5cc13b` | Fourteen task-model calls took 82.6 seconds. Two image inspections took 25.8 seconds. Three screen observations took 1.6 seconds, including one focus failure. | Separate image interpretation cost substantially more than capture. Repeated model steps added further time. |
| Discord task `528bf24e-d4ed-41d4-a69e-6acd731416cf` | Twenty-one task-model calls took 99.5 seconds. Three image inspections took 34.7 seconds. Six observations took 2.5 seconds, including one focus failure. | Improving capture alone cannot remove the larger inference and recovery costs. |

The model column counts the task coordinator's model operations. Image inspection invokes an additional model request through its own tool operation. These totals are not complete task wall-clock measurements: owner response waits, preparation, persistence and scheduling occur between operations.

The two focus failures occurred at `2026-10-16T10:56:32Z` and `11:03:27Z`. Both reported that Windows had not granted foreground focus and that the UI Automation target could not receive focus. Ada reported that it performed no capture or input. The [focus investigation](computer-use-focus-options-2026-10-16.md) explains the Windows restrictions and asynchronous activation behavior behind the proposed remedies.

The later screenshot task `4edab341-81a5-484b-be31-30d2e6dbc83c` also hit Codex unsupported-item errors during image inspection and a separate Zen offer-verification failure. Those failures require transport and route-admission fixes; faster capture does not resolve them.

## Candidate changes

| Change | Resulting behavior | Verification boundary |
| --- | --- | --- |
| Dedicated `launch_application` | Accepts a verified executable and structured arguments, returns when Windows starts it, and releases the launched app from the shell job's lifetime | A disposable Windows application fixture verifies that the receipt returns while the child remains alive. A launch receipt still does not verify playback or another requested outcome. |
| Bounded legacy `run_shell` | Yields a managed shell session after an initial one-second wait instead of blocking until every descendant exits | Shell session regressions cover continued execution, polling, resource ownership and completion. Persistent desktop launches should use the dedicated launch tool. |
| Direct screenshots for image-capable task routes | Supplies exact retained image revisions to the task model; verifies the asset before constructing the provider image input | Fake-provider tests exercise retained references and image delivery. Separate `inspect_image` remains available for text-only task routes or a concrete need for another model. |
| Bounded foreground recovery | Restores asynchronously, waits for activation to settle, records focus evidence, tries scoped input-queue attachment and checks UI Automation focusability before fallback | Native contract checks cover the settlement seam. The external observation helper has a five-second deadline. Actual foreground success on the owner's desktop remains unverified. |

Source and regressions: [application launch](../../apps/server/src/work/applications.ts), [launch tests](../../tests/applications.test.ts), [shell sessions](../../apps/server/src/work/shell-sessions.ts), [shell effect tests](../../tests/shell-effects.test.ts), [retained image resolution](../../apps/server/src/models/retained-images.ts), [inline image tests](../../tests/screen-inline-images.test.ts), [native focus](../../apps/server/native/AdaScreenWindows.cs) and [screen tools](../../apps/server/src/work/screen.ts).

New screenshots also reach a pending native Codex tool response as image content without replacing that task's thread. Removing or changing an earlier supplied image rebuilds from retained evidence. Fake RPC tests cover both cases, and a real Codex executable with a fake provider verified the image response frames. The [Codex compatibility report](codex-item-compatibility-2026-10-16.md) records the separate native-tool exposure fix and its live-model limits.

Scoped input-queue attachment is confined to the owned helper and detached before accessibility inspection, capture or input. It can still block inside Windows, so the external deadline is necessary. Passive observation retains its refusal to activate another app. No synthetic Alt-key workaround, automatic elevation or global foreground-timeout change was added.

An attempted foreground fixture on a private non-input Windows desktop returned no foreground window. That environment could not qualify real activation success without switching desktops. The unsuccessful fixture was removed; no passing live-focus result is claimed. Further qualification must preserve the owner's active desktop and the instruction not to stop Ada without permission.

## Where parallel execution can help

Ada already schedules up to four independent tasks concurrently. Within one task, tool proposals execute sequentially. Screen, image, knowledge and other multi-step operations deliberately require a standalone call so their effects and evidence remain ordered. [Coordinator](../../apps/server/src/work/coordinator.ts), [operation policy](../../apps/server/src/work/operation-policy.ts)

Read-only history contained 134 task-model operations between `10:30Z` and `11:34Z`, with observed concurrency of one. Every model result that day proposed at most one tool. This shows the sampled work did not use available parallelism; it does not prove the four-task scheduler was serializing independent runnable tasks. Changing the tool loop to `Promise.all` would save nothing on those single-proposal results.

Useful next candidates are independent read-only searches or file reads, and child tasks with separate deliverables. Their admission, cancellation and observation ordering need explicit tests before concurrent dispatch. Desktop focus, keyboard input and dependent observe/action sequences must remain serialized. A screenshot needed to decide the next click is a dependency, not parallel work.

Removing an unnecessary image-inspection request avoids a model round trip altogether. That is the better-supported improvement for these traces than increasing the concurrency limit. Faster application launch similarly removes an unintended wait rather than moving it to another worker.

## Unresolved overhead and next measurement

The later screenshot task had 77 intervals from a committed `task.advanced` event to its next `task.claimed` event. Median delay was 1.057 seconds, p90 was 1.645 seconds and the maximum was 2.472 seconds. A separate read-only sample of the scheduling metadata query took 0.5 ms; reading that task's attempts took 14.3 ms. Those samples do not identify the cause of the inter-step gaps or measure persistence-worker queue delay.

Measure process preparation, foreground request and settlement, accessibility, capture/encoding, asset persistence, model inference, persistence queue time and the next scheduler claim separately. Then repeat a fixed task through the candidate with fake providers and disposable applications before comparing an authorized real desktop task. Current fixture results establish narrower contracts. They do not establish a new time-to-play-song or Discord task completion time.
