# Fresh screen evidence after input

The next performance patch removes the separate model decision that requested a screenshot after every accepted action. It also replaces the Paint run's three executable-location shell calls with one read-only application lookup. The earlier [latency investigation](computer-use-latency-2026-10-17.md) records the ten-minute run and the scheduling fixes shipped in 0.11.6.

## Action and capture remain separate facts

`screen_act` still performs one guarded action and consumes its input observation. After native input returns an accepted receipt and confirmed process cleanup, Ada writes that acceptance into the existing SQLite attempt. Resources remain owned while capture runs. There is no storage schema change.

Ada waits 150 ms, then starts one passive capture with a two-second budget. It never requests activation during this step. Before reading pixels, the native helper requires the same window, PID and process start time. The capture then observes current focus, DPI and bounds, checks held input and rechecks the observation after capture. A changed control or title after a legitimate action can become part of the fresh observation; it does not make the old observation reusable.

A successful result contains retained image evidence and a new task-local observation. Image-capable routes receive the exact image revision in the next model request. The model can inspect those pixels and choose its next action without asking for another screenshot. Text-only routes still need an explicit vision route.

Capture failure preserves `accepted: true`, with `goalVerified: false` and an unavailable capture status. No next observation is issued. If capture cleanup is unconfirmed, the operation remains uncertain and keeps its resources. Restart probes only that capture job, retains the original acceptance and never dispatches the input again. A capture interrupted by restart needs a new observation. Pause, Stop and owner or scheduled waits clear reusable observations. The [0.11.8 correction](interpretation-corrections-2026-10-17.md) preserves an observation during brief internal resource contention, with native validation still required before input.

The budget covers settling and the capture attempt. Durable receipt and image writes still depend on storage availability. A frame after 150 ms can precede a slow app update. The model must inspect the actual result and request another observation when it remains inconclusive.

## Controlled comparison

Run after building:

```powershell
node scripts/native-background-check.mjs scripts/benchmark-screen-actions.mjs
node scripts/native-background-check.mjs scripts/benchmark-screen-actions.mjs --reverse
```

The baseline compiles the affected 0.11.6 modules from `ab96f4f9722f160bc1f79a3da04045cd262f9c36`. Both versions use the real coordinator, SQLite journal, asset retention and model image-delivery path. A fake adapter renders a four-click counter as PNGs. The fake model decodes the latest retained pixels before each input and at completion. Each decision has a fixed 300 ms delay; no provider or local model runs.

| Order | Baseline | Candidate | Model calls | Inputs | Verified frames | Refusals |
| --- | ---: | ---: | --- | ---: | ---: | ---: |
| Baseline first | 4.153 s | 3.340 s | 11 to 7 | 4 each | 5 each | 0 |
| Candidate first | 4.194 s | 3.291 s | 11 to 7 | 4 each | 5 each | 0 |

Model calls fell 36.4%. Total time fell about 20% under this fixed fake-model delay, including the new settling interval. This is a protocol and loop comparison, not a live app or model speedup.

Failure checks cover rejected capture, missing cleanup proof, changed identity, stale timestamps, timeout, consumed observations, Stop after acceptance, Pause and restart recovery. They first failed on the old action contract. Coordinator checks cover direct image delivery on vision routes and explicit inspection on text-only routes.

The private native fixture renders five owned WinForms states and exercises the production window/process identity guard against three mismatches. It preserves foreground and pointer position and sends no host input. The production helper also refuses an impossible post-input identity before returning pixels. These checks do not establish end-to-end foreground input behavior in Paint or arbitrary applications.

## Find applications before launching them

The Paint trace used `Get-Command`, app-package inspection and a recursive search inside the selected package to locate its executable. `find_application` now checks PATH, registered App Paths and matching current-user package manifests in one bounded operation. It verifies candidate executable files and returns at most 20 matches. It never launches an app, scans the profile recursively, installs software or starts inference. Missing results describe partial coverage.

Microsoft documents [App Paths registration](https://learn.microsoft.com/en-us/windows/win32/shell/app-registration) and [current-user package inventory](https://learn.microsoft.com/en-us/powershell/module/appx/get-appxpackage?view=windowsserver2025-ps). The manifest supplies declared application executable paths rather than a recursive package-directory search.

A read-only check on this PC found the installed packaged Paint executable in 2.180 seconds, with no warnings and no launch. This is one local observation, not a latency distribution. Requests carry the query as JSON on stdin; it is never interpolated into PowerShell source.

## Remaining measurement

Repeat the same Paint task on the installed patch with the same model and reasoning setting. Record time to first frame, first accepted input, completion, model calls, retries and the actual drawing result. The previous uninstrumented gaps cannot be assigned retrospectively to one cause. Independent background app input remains a separate [prototype](independent-input-workspaces-2026-10-17.md), and long-history storage work remains a separate change.
