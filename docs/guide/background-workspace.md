# Native background workspace

Ask Ada to use a background workspace while you continue working. This experimental tool launches applications on a private Windows desktop and keeps their processes owned by the task. It uses native window messages and available accessibility patterns. It bundles no VM and never falls back to your foreground desktop.

Chrome and Edge receive a new browser profile. Other installed launchers are refused until their instance isolation is qualified. A task may launch its own disposable test program. Native Discord is not qualified; its browser version can use an isolated browser, with sign-in and account actions governed by your task instructions.

| Operation | Current evidence |
| --- | --- |
| Window inventory and capture | Private Win32, Chromium and Electron fixtures |
| Click and Unicode text | Actual state changes in those fixtures |
| Double and right click, Enter | Actual state changes in Chromium and Electron fixtures |
| Scrolling | Chromium fixture changed; Electron behavior remains inconsistent |
| Modifiers, clipboard, real hover | Refused or unavailable |
| General drag | Dispatched fixture messages did not establish dragging; unavailable in the model-facing tool |
| Native Discord and authenticated websites | Not qualified by the disposable fixtures |

Each action needs the exact workspace, window and a fresh observation. Consumed observations cannot be reused. Window ownership, process identity and bounds are checked again. A dispatch receipt does not prove the app changed; Ada must inspect a fresh image and actual application state. Failed follow-up capture never authorizes replaying the input.

Stop, Pause, completion and runtime shutdown close the workspace and its child-process job. Cleanup is checked through the job identity. This is window and input separation, not a security sandbox. Applications still run as your Windows account and can access its files; the workspace does not isolate the shared Windows clipboard or make arbitrary apps safe.

Windows provides one active input desktop and shared ordinary pointer routing. A second mouse or virtual input device does not give every unchanged app an independent cursor. Supported background operations depend on the target's accessibility and message handling. The [native investigation](../research/native-input-completion-2026-10-18.md) and [prototype measurements](../testing/background-workspace.md) state the tested conditions.
