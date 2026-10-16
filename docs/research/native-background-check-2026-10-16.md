# Native UI checks without taking focus

Ordinary candidate evaluators now run on a private Windows desktop. Their native windows retain real coordinates, but cannot take focus from the owner's input desktop through ordinary window activation. Explicit computer-use tools keep their separate authorization contract.

## Why this approach

A second monitor still shares the owner's desktop and focus. Moving every test window far offscreen avoids visible interference but changes placement behavior and can invalidate geometry assertions. Hidden windows alone also change visibility-dependent application behavior.

Windows lets a process start on a named desktop through `STARTUPINFO.lpDesktop`. Children inherit their parent's desktop unless they specify another one. We create one desktop per evaluator job and keep its handle until the owned process tree has been released. Desktop creation failure stops the check. There is no retry on the owner's desktop. See Microsoft's [process startup contract](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/ns-processthreadsapi-startupinfow), [thread desktop connection rules](https://learn.microsoft.com/en-us/windows/win32/winstation/thread-connection-to-a-desktop), and [CreateDesktop documentation](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-createdesktopw).

The production implementation extends the existing AdaJob launcher. It retains atomic job assignment, suspended admission, bounded output, cancellation and descendant cleanup. `WindowsProcess` requires the native helper's private-desktop identity before allowing resume. An older helper that omits that proof cannot silently run the evaluator on the owner desktop. Windows [job objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects) provide the process-tree lifetime boundary.

## What was checked

- A disposable fixture verified its inherited desktop before creating any GUI. Electron then called normal `show()` and `focus()` on that desktop. Its native window remained at x120, y100, width640, height480. Playwright captured readable content.
- The owner's foreground HWND was 133270 before and after the standalone qualification. The fixture used `AdaCheck_ef4dec544eca418cab1178c4af5ac593`; the owner remained on `Default`.
- The production AdaJob path passed the same Electron fixture and an abort check that confirmed writing descendants had stopped after resources were released.
- The existing `test-layout.mjs --task-thread` check passed through the CLI wrapper, including pagination, native expansion and keyboard close. It used disposable application data.
- Passing `--chat-input` to the root script did not select a dedicated branch because this version has none. Its default scenario later timed out waiting for `.ada-response` visibility. That result is unclassified; it does not establish whether isolation caused the timeout.

The initial production regression failed before any fixture GUI was created: the old process boundary reported `Default` rather than a private desktop. Red and green logs are in `artifacts/audit-fixes/72-*.log`. The inspected screenshot is in `tmp/native-background-check/qualification-acsp0u/private-desktop.png`.

## Limits of the evidence

The private desktop reported the same 1920x1080 monitor dimensions but a full-screen work area. It has no owner taskbar. Assertions must use the private desktop's actual work area; this does not qualify placement relative to the owner's taskbar or other applications. Saved evaluation reports mark `geometryScope: private-desktop` and `ownerPlacementVerified: false`.

This qualifies native geometry and Playwright rendering on an inactive desktop. It does not qualify framebuffer capture, desktop sharing, physical input injection, the owner's global hotkeys or interaction with existing applications. The runner never switches desktops or synthesizes native input. A private desktop is not a sandbox against hostile test code that deliberately opens other desktops or changes system state.

For manual background qualification, run `node scripts/native-background-check.mjs <script> [arguments...]` from the intended candidate directory. The wrapper has a 120-second default timeout, owns its descendants through a kill-on-close job, and cancels that job on SIGINT or SIGTERM. Production saved evaluators use AdaJob directly rather than this CLI.
