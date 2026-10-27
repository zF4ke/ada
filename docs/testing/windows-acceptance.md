# Windows acceptance

## Geometry comparison, 30 September 2026

The comparison uses a copied release `Ada.exe` and its Electron runtime with a disposable test main. The native mechanism imports the production presentation coordinator. The alternative keeps a 620-pixel host and updates a rectangular native region with the same spring parameters. Both use the same composer, content, target sequence and keyboard input. Neither starts an Ada server or opens a Tailscale listener.

[Budgets](windows-geometry-budgets.json) were recorded before the first run. They allow no lost input, focus loss or input interception, a 50 ms scheduling p95, a 200 ms worst renderer stall, settlement within 1.5 seconds and at most 32 MiB steady-state working-set growth. These are test criteria for this fixture, not model-task time limits.

Three alternating runs per mechanism each performed ten expansion, reversal and collapse cycles. The test typed through retargeting and checked the exact resulting draft. Native Windows pointer hit testing guarded every click against the disposable process. Clicks and scrolling below the collapsed visible panel reached a sentinel window behind it. The test moved to every display exposed by the session.

| Measurement | Native bounds | Bounded region |
| --- | --- | --- |
| Step interval p95 | 16.17–16.40 ms | 15.99–16.04 ms |
| Renderer frame interval p95 | 4.3 ms | 4.3 ms |
| Worst renderer frame interval | 8.4 ms | 8.4 ms |
| Working set across measured runs | 393.95–398.73 MiB | 397.02–399.45 MiB |
| Input and focus assertions | Passed | Passed |

The measured region advantage is about 2%, below the frozen 20% replacement threshold. It also lacks equivalent native rounded edges and bottom-edge manual resizing. Native bounds remain the production choice. Timing here measures callback scheduling and API calls; it does not measure compositor presentation. The raw samples are retained locally in `artifacts/geometry/comparison-packaged-20260930.json`; the compact [result](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/testing/windows-geometry-result.json) is checked in.

Run sequentially after other native checks:

```powershell
$env:ADA_PACKAGE_DIR = (Resolve-Path release/Ada).Path
node scripts/test-window-geometry.mjs
node scripts/test-layout.mjs --accessibility --soak
node scripts/test-screen-sharing.mjs --lifecycle
```

## Available hardware and remaining checks

The broad packaged layout pass completed after repairing stale fixtures and two real layout defects. Final thinking now stretches through the nested conversation turn while intrinsic sizing excludes that stretch. Navigation constrains the rail after a completed move without snapping a drag back to its previous display.

The pass covered picker motion, retargeted selection, dropdown placement and keyboard use, accounting updates, deletion/restore previews, apps, task artifacts, memory, reduced motion, forced colors, native rail geometry and hide/reopen. Twenty-five axe scans, including separate opaque-fallback scans, reported zero violations. Contrast and `aria-hidden-focus` incompletes remain in the raw report. A 100-cycle panel reversal soak preserved drafts and focus, kept the DOM at 82 nodes and ended with two native windows in 24.8 seconds.

Selected-sharing lifecycle checks passed actual moving/static capture, resized-source aspect ratio, minimized-source rejection, restored-source capture, sampled unsent history, visible sent messages and draft persistence, no idle uploads or audio, renderer reload, Stop and source closure. The genuine disposable Windows input test passed capture, physical coordinate click, Unicode typing and stale/consumed identity rejection. These tests started no production server and changed no owner tasks.

This session exposes one display at 1920×1080, 100% scale and 240 Hz. Windows is 11 Home, build 22631, on a Ryzen 7 5700X with approximately 32 GiB RAM. Electron 44.4.5 reports software graphics in this session. These measurements do not establish accelerated-compositor behavior.

Only en-US and pt-PT keyboard layouts are installed. Unicode typing passes; it is not an actual composition-IME test. The machine supports S3 and hibernate, but a hardware sleep cycle has not been run on the active owner workstation. Emitting a resume event would not satisfy that requirement.

The owner waived physical second-display acceptance on 30 September 2026. Mixed-DPI transitions, negative-coordinate monitor arrangements and display hot-unplug are recorded as waived, not passed. Synthetic display metrics cover implementation branches separately from physical evidence.

Hardware sleep/resume, composition IME and screen-reader interaction remain unperformed. The supported acceptance evidence above covers this workstation, Unicode input and the native disposable targets; it does not establish those additional hardware or assistive-input paths.
