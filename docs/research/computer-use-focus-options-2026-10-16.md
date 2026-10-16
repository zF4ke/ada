# Computer-use focus and latency options

Investigated 2026-10-16 through source inspection and primary Microsoft documentation. No app was focused, captured or controlled for this investigation. Timing and failure observations below came from retained traces reported by the implementing agent, not new live tests.

## Findings

Ada's focus path conflates foreground denial with foreground activation that has not finished yet. Its UI Automation fallback also requests focus on a top-level element without checking whether that element accepts keyboard focus. Fix those two behaviors first. A desktop foreground-permission broker is the next option for actual denied requests; making a background process persistent does not itself confer foreground rights.

The reported traces contain two failures after standard focus followed by a Portuguese UI Automation error meaning "Target element cannot receive focus." Ordinary captures took about 0.3-0.7 seconds, while image-inspection calls took 10-16 seconds. These observations identify separate focus and inference problems. They do not establish exactly which Windows foreground condition failed, because the current helper does not retain the `SetForegroundWindow` return value or activation-settlement timing.

## What Windows guarantees

`SetForegroundWindow` restricts callers according to foreground ownership, recent input, startup ancestry, timeout, menus and foreground locking. It can still deny a request even when listed conditions appear satisfied. Its BOOL return reports whether the request succeeded. A background helper must not assume its owner's task authorization establishes Windows foreground eligibility. [Microsoft SetForegroundWindow](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setforegroundwindow)

Foreground activation also has an asynchronous portion across input queues. Microsoft's explanation specifically warns that immediately calling `GetForegroundWindow` can return the old window after a successful request. Its test-automation example sends bounded `WM_NULL` with `SendMessageTimeout`, then verifies the foreground HWND. This waits for the activation notification to be processed; it does not grant otherwise-denied permission or prove that an app has finished painting. The primary page was retrieved directly after the browsing reader rejected it. [Microsoft activation explanation](https://devblogs.microsoft.com/oldnewthing/20161118-00?p=94745)

`ShowWindowAsync` posts a show-state request rather than waiting for the target app to respond. It can avoid blocking on a hung app, but successful initiation does not prove restoration has completed. `SendMessageTimeout` itself ignores its timeout when the target shares the caller's input queue, another reason not to attach input queues as a workaround. [ShowWindowAsync](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-showwindowasync), [SendMessageTimeout](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendmessagetimeoutw)

`AllowSetForegroundWindow(pid)` lets an already-eligible process delegate foreground permission to a specific process. It fails when its caller lacks that permission. The grant can expire when user input goes elsewhere or another grant replaces it. Use an exact owned PID rather than `ASFW_ANY`; do not describe a one-time grant as permanent permission for an agent session. [Microsoft AllowSetForegroundWindow](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-allowsetforegroundwindow)

## Why the UI Automation fallback fails

Ada calls `AutomationElement.FromHandle(selected).SetFocus()` in [AdaScreenWindows.cs](../../apps/server/native/AdaScreenWindows.cs). The .NET implementation first reads `IsKeyboardFocusable`. If it is not true, it throws `InvalidOperationException` with `SetFocusFailed` before calling the underlying UI Automation focus method. The reported error is consistent with this guard rejecting a top-level container; it does not prove the entire application cannot accept focus. Log the property before attempting the operation. [Microsoft .NET source](https://github.com/dotnet/wpf/blob/main/src/Microsoft.DotNet.Wpf/src/UIAutomation/UIAutomationClient/System/Windows/Automation/AutomationElement.cs)

Microsoft also states that provider-specific `SetFocus` behavior need not bring an element to the foreground or make it visible. A bounded descendant fallback is nevertheless worth testing for explicitly authorized interactive activation when the top-level container is not focusable. Prefer the target's existing focused descendant when available, then a shallow, deterministic search for an enabled, on-screen keyboard-focusable child belonging to the selected window. Never traverse another app, read password values, invoke a control or inject a click just to focus. Verify the selected foreground HWND afterward. This can change the focused control and is not a guaranteed activation method. Keep it out of passive observation. [AutomationElement.SetFocus](https://learn.microsoft.com/en-us/dotnet/api/system.windows.automation.automationelement.setfocus?view=windowsdesktop-9.0)

`WindowPattern.WaitForInputIdle` is not a precise activation or paint-completion test. Its framework-dependent implementation can return after a window was already ready. A long unconditional idle wait would add latency without fixing permission denial. Ada's dedicated MTA thread for UI Automation matches Microsoft's threading guidance and should remain outside Electron's UI thread. [WaitForInputIdle](https://learn.microsoft.com/en-us/dotnet/api/system.windows.automation.windowpattern.waitforinputidle?view=windowsdesktop-9.0), [UI Automation threading](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-threading)

## Ada's process boundary

[ScreenTools.execute](../../apps/server/src/work/screen.ts) launches a new `AdaScreen.exe` through [WindowsProcess](../../apps/server/src/work/process.ts) and [AdaJob](../../apps/server/native/AdaJob.cs) for each inventory, observation, state probe or action. The independent background Node server launches AdaJob, which creates the screen helper. This ancestry is different from a process launched directly while Ada's desktop is foreground. There is no explicit foreground grant in this path.

AdaJob already emits the prepared child's PID while that child remains suspended. The TypeScript `JobEvent` currently does not expose the PID to its authorization callback. That existing preparation boundary is a practical place to request a narrowly scoped desktop grant before resuming the exact helper. This requires a supported native call in the desktop process or a desktop-owned native broker; spawning another arbitrary background utility to make the grant simply moves the same permission problem.

[Desktop bootstrap](../../apps/desktop/src/bootstrap.ts) and [desktop main](../../apps/desktop/src/main.ts) own the user-facing Electron process, hotkey and window focus. They are the appropriate boundary for an explicit interactive-control session. An owner click or eligible desktop interaction can start or grant the broker. After the owner switches elsewhere, later requests may require another legitimate grant. A client-only PC cannot grant foreground rights to an unrelated server PC. UI authorization must refer to the computer being controlled.

## Concrete options

| Option | Expected improvement | Limit |
| --- | --- | --- |
| Record BOOL, restore asynchronously, wait briefly for foreground settlement, then revalidate | Fixes false failures caused by asynchronous activation; identifies actual denial | Does not create foreground permission |
| Skip root UI Automation SetFocus when not keyboard-focusable | Removes a predictable exception and wasted provider call | Root focusability is not a statement about every child |
| Bounded UI Automation focusable-descendant fallback | Can let a provider focus the selected app when its root cannot receive focus | Changes control focus; provider may still fail to foreground the app |
| Scoped input-queue attachment in the owned helper | Can enable cross-thread focus/activation for ordinary same-desktop apps | Can synchronously hang; requires strict identity/desktop checks and process watchdog |
| Desktop grants the prepared helper's exact PID before resume | Fits the existing suspended-child ownership boundary and keeps short-lived helper cleanup | Desktop must actually be eligible; user activity can revoke the grant |
| Desktop-owned persistent control broker started during owner interaction | Avoids repeated CLR/UIA startup and provides one place for cancellation and foreground events | Persistence alone does not preserve foreground rights; provider hangs need isolation/restart |
| Owner brings the selected app forward, then Ada continues | Reliable fallback without granting broad rights | Requires owner action when Windows refuses the request |

Retain exact HWND/PID/start-time/executable validation, fresh observation checks, held-input refusal and foreground verification immediately before capture and every input operation. Return separate results for activation requested, activation denied, activation timed out, provider not focusable and target changed. Never capture the previous app and label it as the selected app.

### Scoped AttachThreadInput fallback

`AttachThreadInput` is a documented API for temporarily sharing input state. Microsoft explicitly identifies it as a way for `SetFocus` to address a window on another thread's queue. It requires distinct non-system threads with message queues on the same desktop, resets keyboard state and fails with a journal-record hook. These facts support investigating a narrow interactive fallback, not treating attachment as guaranteed foreground permission. [AttachThreadInput](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-attachthreadinput), [SetFocus](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setfocus)

Proposed constraints for Ada:

1. Run only after normal activation/settlement fails, only for `mode: interactive`. Preserve the passive refusal path unchanged.
2. Revalidate selected and current foreground HWNDs, their creating thread IDs, process start identities, matching session and integrity, and the same desktop. These equality checks are Ada's proposed scope restrictions. Reject elevated, inaccessible and secure-desktop targets; do not switch desktops. [Window thread IDs](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getwindowthreadprocessid), [Thread desktop](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getthreaddesktop)
3. Ensure the helper thread has a message queue. Deduplicate thread IDs; attach only the pairs required for the measured fallback and track every successful attachment.
4. Issue one narrowly scoped activation request, then detach every successful pair in reverse order in `finally`. Do not capture, enumerate UI Automation, inject input or run a model call while queues remain attached. Perform bounded settlement and exact target verification after detaching.
5. Keep an external helper deadline. Attaching queues can turn focus/activation calls synchronous; if a target hangs, control may never reach `finally`. A separate timer thread cannot promise clean detachment of a blocked call. AdaJob must terminate the owned helper and report uncertain focus state rather than claim normal cleanup. [Microsoft input-queue explanation](https://devblogs.microsoft.com/oldnewthing/20130607-00/?p=4143)
6. Test this on a private desktop with disposable fixture windows, without `SendInput` or switching the owner's input desktop. Include an intentionally hung target and verify helper termination and subsequent queue responsiveness. Passing this fixture establishes mechanics, not a universal Discord/Electron guarantee.

The short-lived helper already gives Ada a process-isolation boundary for this fallback. This makes it a more practical first experiment than attaching Electron's main thread or the long-lived coordinator to another app. Try normal activation, bounded settlement, provider-aware focus, then scoped attachment; stop after the bounded chain instead of model-driven retries. Keep the desktop grant broker as the supported permission path when available.

Do not synthesize Alt keys, change the global foreground timeout or elevate automatically. `SendInput` has a separate integrity boundary and cannot inject into a higher-integrity target; failed results do not identify UIPI as the cause. Diagnose that independently from foreground timing. [SendInput integrity limits](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput)

## Speed work that follows from the traces

[ImageInspector.inspect](../../apps/server/src/work/images.ts) invokes a separate image-capable model request with a high-detail image, then returns text to the task model. Its 10-16 second reported calls dominate the 0.3-0.7 second capture path. Repeatedly improving capture alone cannot remove that separate inference round trip.

For simple control discovery, return the existing bounded accessibility tree with the screenshot and let the task use names, states and rectangles directly. For visual tasks, investigate supplying the retained screenshot directly to the current image-capable task route, with an exact revision reference, rather than requiring a second interpreter call for every observation. Keep separate inspection available when the task route lacks images or needs another route. These are design options, not measured improvements.

Instrument separate durations for process preparation, restore, foreground request, settlement, accessibility, pixels/encoding, asset persistence, vision inference and task continuation. Reuse a helper only after these measurements show useful savings. Do not carry stale HWNDs, control elements or observation authority across helper restarts.

## Validation before claiming a fix

Use a disposable fixture window for deterministic unit/integration checks. Cover delayed activation, false BOOL return, a non-focusable root with a focusable child, a minimized window, window replacement, hung provider and a foreground change during capture. Fake grant calls should verify exact PID ownership, rejection and cancellation before resume. These checks need not focus an owner's application.

An owner-authorized live check must separately cover owner input during a grant, a background Node server, a desktop-owned broker, a remote/client-only arrangement and an elevated target. Report actual foreground transitions and phase timings. Until those checks run, the broker and settlement changes remain proposed improvements rather than a guarantee that Windows will activate every app.
