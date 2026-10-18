# Native background workspace

Ask Ada to work in the application you need while you continue using the PC. It prefers native background controls. It can use a private Windows workspace or attach to an existing application window, using accessibility patterns and targeted window messages. It bundles no VM.

An attached workspace controls the selected window and its owned dialogs. Closing it leaves the application running. Chrome and Edge can instead launch with a fresh browser profile on a private desktop. Other installed launchers need instance qualification before private launch; Ada can still try their existing windows.

If an operation needs real foreground input, Ada can use a brief interaction in the same application. It checks for owner activity, attempts the action, captures the result and attempts to return focus and the pointer before the next model decision. It yields when you use shared input. Necessary foreground work does not require another permission question. Ask explicitly when you want Ada to use the application you are viewing on your current desktop. A different application or browser version is the last resort.

| Operation | Current evidence |
| --- | --- |
| Window inventory and capture | Private Win32, Chromium and Electron fixtures |
| Existing-window attachment | A disposable WinForms application, with unrelated windows excluded and both processes surviving detach |
| Accessibility actions | Exact value replacement, toggle, invoke, selection and range changes in a WinForms fixture |
| Click and Unicode text | Actual state changes in those fixtures |
| Double and right click, Enter | Actual state changes in Chromium and Electron fixtures |
| Scrolling | Accessibility page scrolling changed actual state in Chromium and Electron fixtures; targeted wheel behavior varies |
| Modifiers, real hover and drag | Background methods remain limited; the brief adapter exposes native screen actions, with shared-desktop acceptance still pending |
| Clipboard | No independent background clipboard |
| Brief foreground work | Adapter and cancellation regressions, native policy checks and helper compilation. Shared-desktop interaction still needs live acceptance |
| Native Discord and authenticated websites | Account workflows are not qualified by the disposable fixtures |

Each action needs the exact workspace, window and a fresh observation. Consumed observations cannot be reused. Window ownership, process identity and bounds are checked again. An attached app that is currently foreground must have no held input and at least 500 ms of input idle time before an action starts. Tasks controlling the same process serialize operations. A dispatch receipt does not prove the app changed; Ada must inspect a fresh image or actual accessibility state. If a pixel capture fails after accepted input, Ada tries fresh accessibility state without repeating the action. A failed follow-up observation never authorizes replaying input.

Stop, Pause, completion and runtime shutdown close task-owned workspaces and their child-process jobs. Existing applications detach and stay running. Cleanup is checked through the job identity. Applications still run as your Windows account and can access its files. A private desktop is not a security sandbox and does not isolate the shared Windows clipboard.

Windows provides one active input desktop and shared ordinary pointer routing. Brief foreground interaction can still be visible. Its result reports whether focus and pointer restoration succeeded, yielded to your activity or could not be confirmed. A second mouse or virtual input device does not give every unchanged app an independent cursor. Supported background operations depend on the target's accessibility and message handling. The [native investigation](../research/native-input-completion-2026-10-18.md) and [prototype measurements](../testing/background-workspace.md) state the tested conditions.
