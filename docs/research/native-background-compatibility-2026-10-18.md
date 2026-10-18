# Expanding native application compatibility

Investigated 2026-10-18 through Microsoft and application documentation, upstream source, and read-only inspection of installed Discord program code. No application, model, account workflow or Windows configuration was started or changed. This is implementation guidance, not a new compatibility measurement.

Subsequent implementation and explicitly authorized fixture tests are recorded in the [native qualification report](../testing/background-workspace.md#broader-native-checks-for-0131).

## Direction

Make the requested native application work first. Add generic control capabilities and an existing-window attachment mode before routing work elsewhere. The owner's latest instruction permits brief automatic foreground work when necessary, without another permission question. A different app or web version is the last resort. No VM, driver, session patch, owner-app restart or owner Ada shutdown is authorized here.

Use the same task and evidence when changing interaction methods. Try supported background methods for the current operation, observe uncertain effects, then use the ordinary foreground backend if that operation needs real input. Do not repeat an uncertain click or message submission through another method. Changing methods must preserve the destination, draft, account and authorization.

## Generic native controls

The current [native worker](../../apps/server/native/AdaBackground.cs) limits semantic click/text handling to Chrome-class roots and otherwise posts messages. Remove that class restriction for discovery and expose supported actions for each scoped element. UIA providers advertise their own patterns, which can change with control state. A process or toolkit name alone is insufficient qualification. [Microsoft pattern contracts](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-controlpatternsoverview)

| Intended operation | Background mechanism to add | Qualification check |
| --- | --- | --- |
| Activate a button | `InvokePattern.Invoke` | Actual counter, dialog or navigation changes |
| Choose tabs, list items or multiple items | `SelectionItemPattern.Select`, `AddToSelection`, `RemoveFromSelection` | Exact selected set, including multi-selection without Ctrl |
| Check or uncheck | `TogglePattern` with current-state inspection | Requested state, including three-state controls |
| Open menus, trees and combo boxes | `ExpandCollapsePattern` | Expanded state and selectable child discovery |
| Set a slider or spinner | `RangeValuePattern.SetValue` | Range validation and independently read value |
| Scroll a container or reveal an item | `ScrollPattern`, `ScrollItemPattern` | Scroll percentages, visible target and unchanged unrelated containers |
| Replace an editable value | `ValuePattern.SetValue` | Exact Unicode and read-only refusal |
| Read/select document text | `TextPattern` and text ranges | Exact selected range; never advertise this as text insertion |
| Older accessible controls | `LegacyIAccessiblePattern` default action, selection or value | Explicitly supported action and observed result |

Selection has direct add/remove methods. Scroll and range-value methods are available through the managed APIs already used by Ada. These replace many tasks otherwise attempted through modifier shortcuts or slider dragging. [Selection](https://learn.microsoft.com/en-us/dotnet/api/system.windows.automation.selectionitempattern), [scroll](https://learn.microsoft.com/en-us/dotnet/api/system.windows.automation.scrollpattern), [range value](https://learn.microsoft.com/en-us/dotnet/api/system.windows.automation.rangevaluepattern)

`TextPattern` reads and selects text but does not insert or modify it. Appending the current `ValuePattern` value also loses an insertion point and selection semantics. Expose replace, append and select as separate operations rather than claiming ordinary typing semantics. [TextPattern limits](https://learn.microsoft.com/en-us/dotnet/framework/ui-automation/ui-automation-textpattern-overview)

The native legacy-accessibility client supports default actions, selection and value changes. Ada's .NET Framework wrapper does not automatically expose every newer native pattern, so use COM interop where needed rather than inferring support from a missing managed type. [Legacy accessibility interface](https://learn.microsoft.com/en-us/windows/win32/api/uiautomationclient/nn-uiautomationclient-iuiautomationlegacyiaccessiblepattern)

Implementation recommendations:

- Return observation-bound element IDs, name, role, enabled/read-only state and action capabilities. Resolve IDs only under the exact selected root, process identity and observation. Avoid global point lookup, which can select the owner's desktop.
- Include the root itself, not only descendants. Recheck ancestry and provider process before dispatch. Do not retain stale UIA objects after navigation or process replacement.
- Query the owned subtree with bounded traversal and cached properties. Per-property cross-process calls are expensive. Refresh caches after state changes. [UIA caching](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-cachingforclients)
- Treat an item absent from a large tree as potentially virtualized. Native `ItemContainer` and `VirtualizedItem.Realize` can retrieve such items; `ScrollItem` can then reveal them. This is a later extension if the managed worker lacks the native interfaces. [Virtualized items](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-workingwithvirtualizeditems)
- Keep UIA on the dedicated windowless MTA worker. Retain an external deadline even for semantic actions. Microsoft documents that provider-dependent `Invoke` can block on modal dialogs. [Threading](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-threading), [Invoke behavior](https://learn.microsoft.com/en-us/dotnet/api/system.windows.automation.invokepattern.invoke)

## Already open applications

Attach to an explicitly selected existing HWND without launching, moving, adopting or killing its process. Keep attached windows separate from the workspace's kill-on-close process job. Detach and Stop must leave the owner app alive. Limit action scope to the selected root and explicitly discovered related dialogs, rather than every window with the same executable name.

Attempt semantic actions first, then qualified targeted messages. UIA requires no Ada-generated pointer movement, but an application's provider can open dialogs or activate windows in response. Therefore, absence of global-input calls alone cannot prove that an attached app will never change focus. Monitor foreground identity and record such changes. The owner has authorized foreground use when needed, so report the actual method instead of claiming invisible interaction in those cases.

Message dispatch remains subject to integrity boundaries. Administrator windows and secure system dialogs require different authority; silently elevating Ada is outside this work. [Message integrity restrictions](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendmessage), [UIA security](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-securityoverview)

## Launch isolation and Discord evidence

Electron applications choose whether to take a single-instance lock. Their application code can override `userData`, so a universal `--user-data-dir` recipe is unsafe. VS Code explicitly documents isolated user-data directories; Chromium has its own profile singleton implementation. Maintain recipes by application identity and relevant version evidence, not executable basename. [Electron instance API](https://www.electronjs.org/docs/latest/api/app#apprequestsingleinstancelockadditionaldata), [Electron path override](https://www.electronjs.org/docs/latest/api/app#appsetpathname-path), [VS Code isolated instances](https://code.visualstudio.com/docs/configure/command-line), [Chromium singleton source](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/browser/process_singleton_win.cc)

Installed Discord has a useful native recipe candidate. Read-only source inspection found:

- Program archive `%LOCALAPPDATA%/Discord/app-1.0.9262/resources/_app.asar`, internal file `bundle.js`.
- Archive SHA-256 `CBD26748B01C1B4847DC5471C4D2E1E46D69B0EB6F6C3347AA66CA992267E9B8`.
- Adjacent `Discord.exe` SHA-256 `A3B85524AC280F887EA77BC3D25F53143E1521F891D6863442C74F38A4564BFA`. PowerShell Authenticode verification returned `Valid`, signer `Discord Inc.`, certificate thumbprint `6C7552617E892DFCA5CEB96FA2870F4F1904820E`. A signed executable does not attest the separate ASAR contents.
- Adjacent `build_info.json` identifies stable `1.0.9262`, release `discord-desktop-7e0a1fef1fc1295b33b9404e5b77f1ae39d0c6e0`.
- The bundle bypasses `requestSingleInstanceLock` when `--multi-instance` is present.
- It reads `DISCORD_USER_DATA_DIR` as a root and appends the release-channel directory, `discord` for stable, then calls `app.setPath` for user data. Versioned data, cache and logs derive from this path.
- The bundle also initializes an updater and derives the executable directory from `process.execPath`. A separate profile does not establish that shared install/update paths are untouched.

These findings come from Discord's installed program, not a supported public command-line contract. They justify testing a direct versioned executable with an Ada-owned data root and `--multi-instance`. They do not justify launching the owner's installation automatically. First qualify a disposable copied installation, no account sign-in, with executable/archive hashes, child-process/job ownership, filesystem writes and foreground checks. Never use `Update.exe`, the owner's profile, guessed flags, or a lock-bypass patch. Reject any escape to an existing process. Auto-updating program code needs requalification.

Discord publishes Stable, PTB and Canary builds, but its testing-client page does not prove independent background input or safe profile isolation. Installing another channel is a separate choice, not the default solution. [Discord testing clients](https://support.discord.com/hc/en-us/articles/360035675191-Discord-Testing-Clients)

## Spotify and generic native media control

For existing media apps, Windows exposes media sessions with source app identity, supported controls, playback state and attempted play, pause, seek and next/previous operations. This is a generic native mechanism without moving focus or launching another app. Select the exact session by `SourceAppUserModelId`; do not operate the system's guessed current session. Confirm returned state, account for supported-control flags, and qualify WinRT availability/capability requirements in Ada's packaging. This research did not enumerate the owner's playback or change it. [Session manager](https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssessionmanager), [session operations](https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssession)

This can cover transport operations if Spotify exposes a session. It does not provide arbitrary library search or UI editing. Spotify's own playback API is a later app-specific option with OAuth and Premium requirements, rather than evidence for a universal desktop launch recipe. No first-party supported independent-profile launch contract was established for Spotify in this investigation. [Spotify playback API](https://developer.spotify.com/documentation/web-api/reference/start-a-users-playback)

## Dragging, shortcuts and capture

UIA Drag and DropTarget describe drag state; Microsoft's Drag interface cannot initiate or control a drag. Posted mouse sequences can work for controls reading those messages but fail in controls checking physical key state, mouse capture or OLE drag/drop. Preserve the current experimental status until actual-state fixtures cover these cases. A semantic move, select, range-value or file-picker operation may complete the same task. [UIA Drag limit](https://learn.microsoft.com/en-us/windows/win32/winauto/uiauto-implementingdrag)

`SetKeyboardState` changes only the calling thread's input table. `AttachThreadInput` shares focus and state, cannot cross desktop boundaries, and is not an independent keyboard. `GetAsyncKeyState` can fail on inactive desktops. Do not advertise posted Ctrl/Alt/Shift sequences as universal shortcuts. [Thread key state](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setkeyboardstate), [thread attachment](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-attachthreadinput), [asynchronous state](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getasynckeystate)

`PrintWindow` is synchronous and asks the target to render. Test changing text, menus and pixels; success is not capture fidelity. Windows Graphics Capture can create an item for an HWND on Windows 10 1903 onward, making it a candidate for attached GPU windows. The API contract does not establish hidden-desktop support, so measure that separately. [PrintWindow](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-printwindow), [window capture interop](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow)

Software rendering can help controlled Chromium/Electron fixtures. Electron's offscreen paint API requires application cooperation and is not an external capture API for unchanged Discord. Disabling hardware acceleration must occur before app readiness. Never restart or reconfigure an owner app just to obtain a screenshot. [Electron offscreen rendering](https://www.electronjs.org/docs/latest/tutorial/offscreen-rendering), [acceleration timing](https://www.electronjs.org/docs/latest/api/app#appdisablehardwareacceleration)

## Brief foreground work before changing applications

Use the existing foreground backend only for operations that need it, after inspecting native capabilities. Keep the exclusive input lease around a bounded input/capture batch and release it before model inference or network waits. Always release Ada-held buttons and modifiers on cancellation. Refuse to combine an action with modifiers the owner is already holding, rather than releasing their keys. `SendInput` uses the shared input stream and existing pressed keys affect it. [Input contract](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput)

Restore prior focus or cursor position only when the exact previous window identity remains valid and no intervening owner input or unrelated focus change occurred. Otherwise leave the owner's new choice alone. `GetLastInputInfo` reports event time, includes injected activity and need not be monotonic; it cannot alone prove that restoration is safe. Use explicit injection tracking and conservative cancellation without recording typed content. [Last input limitations](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-getlastinputinfo)

Qualify each new method against independent fixture state, owner-input coexistence, cancellation, replaced windows, modal dialogs, uncertain dispatch and hung providers. Record app/version, supported operation, method, timings and evidence. Reserve another app/web route for a concrete compatibility failure. This expands native coverage without claiming a second independent hardware seat or guaranteed support for every app.
