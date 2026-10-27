# Native background workspace qualification

The 18 October 2026 checks used Windows 11 Home build 22631.6199 on the owner workstation. All controlled windows were disposable fixtures on private Win32 desktops. No owner application, native Discord instance, browser profile, model or account was used by these checks. Chrome and Electron fixtures explicitly used software rendering and enabled renderer accessibility.

## Reproduce

```powershell
npm run build
node dist/tests/test-background-workspace.cjs
node dist/tests/test-background-browser.cjs
node --test dist/tests/background-tools.test.cjs
```

The first native runner creates a WinForms target with retained state. The second serves a local HTML fixture to an isolated Chromium profile and an Electron application. Input uses the production native worker. HTML state reaches the independent runner over loopback; Playwright and DevTools do not perform these input actions. The report records dispatch separately from observed effect.

Local artifacts are `artifacts/background-workspace/result.json`, `browser-result.json` and the corresponding captures. These contain only synthetic fixture content. Repeated investigations retained earlier stdout locally; earlier failed trials are not counted as passing evidence.

## Observed results

Win32 Unicode entry produced the exact `Café 日本語 😀` string. A click changed the button count, right click reached its handler, reused observations and foreign HWNDs were refused, and modifier chords were rejected. The drag dispatch did not produce a drag event.

The final guard run also refused input after moving the target and after replacing its HWND. A deliberately hung capture hit its bounded worker timeout, and the named-job probe confirmed cleanup.

Both browser fixtures produced the exact Unicode string, three click events, one double click, one right click and an Enter event. Chromium scrolling changed the scroll offset to 200. Electron scrolling varied between trials and is unqualified. Neither established dragging. Fresh captures changed after actual application changes. This proves changing rendered content in these fixtures, not every window's rendering completeness.

In one retained trial, captures took about 26 to 60 ms. Posted operations commonly returned in tens of milliseconds; UI Automation button invocation took about 2.1 seconds. These are adapter phase timings with software rendering, without model inference. They are not end-to-end speed claims or representative hardware budgets.

Early trials exposed two implementation defects. Console decoding corrupted UTF-8, and unbounded accessibility rectangles produced invalid JSON containing Infinity. The worker now uses UTF-8 and omits empty/nonfinite rectangles. Correct observed coordinates and accessibility patterns also separated effective button/text actions from accepted but ineffective messages.

## Ownership and cleanup

The desktop handle omits switch permission. The worker imports no `SendInput`, `SetCursorPos`, `SetForegroundWindow` or desktop-switch function. It verifies membership by enumerating its own desktop and checking process-job ownership. UIA inspection stays rooted in an owned window and filters unowned provider processes. Child job membership is attached atomically during suspended process creation. Stop, EOF and timeout terminate that job; a named-job probe checks cleanup.

Tool regressions use a real SQLite worker and fake native transport to verify task isolation, image retention, no blind replay after uncertain input, unqualified launcher refusal and per-workspace resource admission. The coordinator uses the normal operation journal and supplies retained images inline to vision-capable models. Pause, completion and server shutdown use the same owned cleanup path.

The checks collect no owner keystrokes. Static absence of global-input calls, private desktop membership and process ownership establish the adapter's separation mechanism. They do not qualify every external application's single-instance behavior, desktop notification effects or filesystem access. This is not a security sandbox.

## Live task

A separate live task used Codex GPT-6.1-Sol at low effort with a disposable SQLite home and WinForms program. The budget, recorded before inference, was 120 seconds and eight model calls. The first trial reached the exact text and one click in about 24 seconds but exhausted the call budget before finishing. It is a failed trial. Clarifying that input already returns the verification image removed an extra inspection request. The second trial completed in 28.294 seconds within eight calls, and independent fixture state verified the exact marker and one click. This is one simple task on one configured route, not a general task-speed guarantee. Subscription token usage and monetary cost were unknown.

Reproduce that explicit live check with `node dist/tests/evaluate-background-task.cjs --live`. It consumes the configured subscription route. Local models are not loaded. Local reports are `artifacts/background-workspace/live-task.json` and the retained first-trial report.

## Supplemental dialog check after publication

The released 0.12.0 binary also passed a disposable WinForms menu and Windows Open-file dialog fixture. The menu incremented its independent count exactly once, and the dialog selected `fixture.txt`. Opening the modal dialog timed out after dispatch because its synchronous click handler waited for the dialog to close. The runner observed the newly opened owned window and continued without replaying that click. An earlier trial stopped at the uncertain receipt and is excluded from passing evidence.

The [supplemental report](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/testing/background-dialogs-2026-10-18.json) records the released binary identity, measured operations and a snapshot of the fixture root's memory and handles. Those figures exclude browser descendants and are not representative load budgets. Run `node dist/tests/test-background-dialogs.cjs` after building the runner, with the intended package already at `release/Ada`. This check uses that packaged worker and returns failure when the observed menu or selected file differs.

This qualifies one fixture's menu and picker, not arbitrary applications or authenticated workflows. It does not change the launch restrictions in 0.12.0.

## Limits

The original prototype admitted isolated Chrome/Edge launches and task-local test executables. The following expansion also supports attachment to existing selected application windows. Other installed private launchers still require isolation qualification. Edge now passes the browser matrix described below.

## Existing-window and accessibility expansion

The expanded worker passed a disposable WinForms fixture on a private desktop. Exact value replacement, toggle, invocation, selection and range changes reached independent application state. Foreign windows, a foreign process, launching through an attached worker and consumed controls were refused. Closing the worker left both the attached application and an unrelated application running. No owner input was used. Reproduce with `node dist/tests/test-background-existing.cjs`; the local report is `artifacts/background-workspace/existing-window.json`.

The browser fixture now derives input coordinates from its actual document bounds. Accessibility page scrolling changed the actual scroll offset in both Chromium and Electron. Both also verified exact Unicode text, three clicks, one double click, one right click and Enter. Targeted Electron wheel delivery remains unreliable; accessibility scrolling provides the checked method. General dragging remains unqualified.

Existing-window ownership includes the selected process identity and its allowed descendants. Control identities are scoped, short-lived and consumed by input. Tasks attached to the same process serialize operations; separate private workspaces can proceed concurrently. Accessibility providers can activate windows themselves. The worker reports observed foreground changes, but this is not a continuous guarantee of unchanged focus.

When pixels fail after accepted input, the tool tries fresh accessibility state. Fake transport tests verify that this recovery never repeats input. An unavailable image does not erase the accepted receipt or establish that the goal was achieved.

## Brief foreground adapter

The separate screen helper accepts bounded brief interaction in the same selected application. It tracks only event counts and tags for input coexistence, reserves time for cleanup, and attempts to restore the original window identity and pointer before returning. Cancellation stops further actions while allowing restoration to finish. Owner input causes it to yield. The helper's lifetime is four seconds; the host's independent deadline is six seconds. Restoration failures are reported explicitly.

The native policy runner passed 46 delayed-input, cancellation and partial-cleanup checks plus five production JSON refusals. Those checks deliberately ran no hooks, global input, capture or focus activation. Run `node scripts/native-background-check.mjs scripts/test-screen-brief-native.mjs`. Transport regressions verify accepted receipts survive cancellation, same-call frames remain associated with the target, and no extra foreground capture or replay occurs after restoration.

The explicit live qualification below now checks hook delivery and focus restoration. Authenticated native workflows remain unqualified. The brief adapter does not establish another input seat or support for every application. Clipboard, real hover and general background drag remain limited. No driver, VM backend or Windows session modification is included.

## Broader native checks for 0.13.1

The earlier paragraphs retain the prototype results. The new checks use the production native helpers, disposable files and new profiles. They perform no account sign-in, message submission or model inference. The owner separately authorized shared-input tests while leaving the PC idle. These foreground checks are visible and must never count as background coexistence evidence.

| Application | Actual result |
| --- | --- |
| WinForms and WPF | Exact value replacement, toggle, invoke, selection and range changes reached independent file state. Both selected and unrelated applications survived detach. |
| Chrome, Edge and Electron | Exact Unicode text, three clicks, one double click, one right click, Enter and accessibility scrolling reached independent HTML state. Captures changed. |
| VS Code | An attached isolated instance advertised editor value replacement but left the value unchanged. A targeted window-message click focused the editor. Fresh value replacement worked in one run; another needed targeted text after observing the value unchanged. Accessibility File-menu actions saved exactly `Ada native Café 日本語 😀` to the disposable file. Detach left the instance alive. |
| Discord 1.0.9262 | A copied installation and a new signed-out profile accepted `ada-fixture@invalid.invalid` through accessibility value replacement. No form was submitted. Original executable and ASAR hashes remained unchanged. |

The Discord check reconstructs only public host-install metadata in its disposable installation database. Copying the versioned program directory alone triggered `InconsistentInstallerState`, because the updater had no installed-host record. No account profile, install identity or owner authentication is copied. `DISCORD_USER_DATA_DIR` and `--multi-instance` come from inspected program code. The ordinary installed Discord launcher remains refused; this check qualifies native controls in the copied signed-out app, rather than automatic launch of the owner's account.

An attached VS Code tree initially exhausted its 1.2-second read budget after 51 controls. The worker reopened the same process for each node. Caching process validation within one read-only traversal reached the 200-control cap and included the editor. Each action still validates current process and control identity independently. The new delivery choice never automatically repeats an uncertain action.

The qualified VS Code launcher is available through the normal workspace tool. It creates unique user-data and extensions directories, disables extensions, requests a new window and rejects profile or session overrides. Its private settings disable updates, telemetry and bundled AI features and enable renderer accessibility. A first-run AI sign-in dialog had covered the editor while accessibility still exposed its underlying controls. Disabling bundled AI features removes that dialog in the fresh task profile. Workspace trust remains enabled. The application check uses that production launcher, attaches the resulting exact window, saves the independent document and confirms that detach leaves the application alive.

Reproduce after building:

```powershell
node dist/tests/test-background-existing.cjs --wpf
node dist/tests/test-background-apps.cjs
node dist/tests/qualify-native-discord.cjs --copy-installed
```

The shared-input fixture exercises exact Unicode typing, a real Ctrl+A handler, one click and a drag. Independent fixture state proves each effect. After each call, it compares the actual foreground HWND and pointer with their original values. It also checks cancellation restoration, an already-foreground target and yielding to a simulated choice of another foreground window. The harness returns its own windows to the original app after that simulated choice; this cleanup is separate from Ada's restoration result.

The live failures exposed three production defects. A DWORD-sized injection tag fixed mouse events being classified as foreign input on this host. Bounded activation now creates its worker's message queue, attaches the necessary queues only while activating and detaches before capture or input. Restoration accepts an owner window that is already foreground and observes a brief null-foreground transition without issuing another activation. A pending activation cannot authorize capture or input, and an independent host deadline still bounds the process job. Windows refusal or a stalled target can remain an explicitly unconfirmed restoration.

```powershell
# Installs real hooks without sending input or requesting foreground.
node scripts/qualify-native-foreground.mjs --hooks
# Sends input only to disposable fixtures. Requires an idle owner desktop.
node scripts/qualify-native-foreground.mjs --live
# Independently samples the main desktop while the background matrix runs.
node scripts/qualify-background-coexistence.mjs --idle --discord
```

Local reports are under `artifacts/native-foreground` and `artifacts/background-workspace`. The coexistence observer records counts, sampling gaps and broad app/desktop categories. It retains no window titles, owner text, keystrokes or pointer history. An observed input-desktop change fails that measurement; an operation's successful app state cannot override it. Sampling also cannot exclude changes shorter than the largest observed gap.

The first complete matrix ran while the owner continued using the PC. Its focus and pointer changes make it inconclusive as an unchanged-desktop measurement. A separate 2.76-second WinForms trial during an owner-confirmed idle interval reached exact Unicode file state with zero foreground or pointer changes across 175 samples, with a maximum 17 ms gap. This qualifies that short fixture trial, rather than every application in the longer matrix. Reproduce with `node scripts/qualify-background-short.mjs --idle`.
