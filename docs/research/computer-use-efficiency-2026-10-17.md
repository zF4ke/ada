# Monitoring overhead and long-task checks

The long Discord task ran on 16 October before the update was installed. It is historical evidence, not a benchmark of the new installed build. This investigation used SQLite read-only with `query_only`; it did not start a coordinator, change retained data, access Discord or control the desktop.

## Trace findings

The task retained 2,026 attempts: 1,040 task-model calls, 231 screen observations and 116 separate image inspections. It started 153 shell sleeps and made 445 shell polls. Fourteen text-entry operations drafted messages. Accepted input alone does not establish delivery or usefulness.

The median gap between one operation ending and the next being admitted was about 3.77 seconds. That is a trace interval, not an attributed database cost. Screen observations totaled about 74 seconds; task-model calls about 79 minutes and image inspections about 19 minutes. Shell execution and polling overlap, so their durations must not be added as independent time savings.

Older requests did not include the captured image as a retained-image reference in the next task-model input. Direct screenshot delivery is already implemented and covered by [inline-image checks](../../tests/screen-inline-images.test.ts). This pass must not claim that older fix again. Focus refusal and a stopped music-replay task also appear in the older evidence; their behavior after the update remains unqualified here.

## Current-source changes

The tool set lacked a scheduler wait for requested monitoring. Model-written `Start-Sleep` sessions created process ownership and repeated poll turns merely to pass time. `wait_for_update` now records a 1 to 300 second deadline, stores the continuation and releases the worker. Idle time starts no shell and invokes no model. Restart preserves the original deadline. Stop, Pause and steering keep precedence. Waking observes nothing and cannot authorize input with an old screen observation.

Advancement also hydrated every prior request and result to check for pending work. Admission repeated the scan to find live JavaScript or shell effects. The replacement uses metadata predicates and hydrates only matching live effects. Historical evidence remains available for history and completion verification.

A regression first failed when advancement hydrated settled history. It also verifies that an unresolved operation still blocks advancement. Coordinator checks cover idle model-call counts, concurrent work, restart and Stop/Pause. Existing shell and JavaScript checks cover live leases and cleanup.

## Read-only measurement

On the historical 2,026-attempt task, full-history hydration took 653.06 ms. Three replacement checks, each checking active operations and selecting live effects, took 10.96, 8.72 and 9.55 ms. This stopped task had no active effects. Legacy hydration ran first, so warm-cache order limits the comparison. This is not end-to-end response latency or a promised speedup.

Run the [benchmark](../../scripts/benchmark-task-admission.ts) after building:

```powershell
node dist/tests/benchmark-task-admission.cjs --data-dir C:\path\to\Ada --task TASK_ID --output artifacts\task-admission.json
```

It opens the selected database read-only and never prints request or result content.

## Interaction strategy

Use a connected, task-authorized read interface for change checks when available. The Discord connection is read-only; it supplies no message-send API. For requested screen interaction, verify the destination and current state before sending. Preserve fresh-observation and focus checks instead of batching blind input to save turns.

Back off between quiet monitoring checks instead of narrating each wait. Use pixels directly on an image-capable task route. Extra inspection needs a specific unresolved question. An authorized monitoring task can continue while Ada has nothing useful to say. Voice has separate [research](conversational-voice-2026-10-17.md) and [evaluation limits](../testing/conversational-voice.md).

No live focus, account messaging, physical hardware or local-model qualification occurred in this pass. The running installation remains unchanged until the owner authorizes a restart.
