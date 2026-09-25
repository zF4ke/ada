# Foreground screen capture and input

`screen_observe` captures the current visible foreground window's screen rectangle as a PNG. The owner must focus the intended application. It records window and focused-control handles, process ID and start time, title, physical bounds, DPI, capture time, and scope. The image is retained with an exact observation source link. Other windows can cover part of the rectangle, so the scope does not claim an unobstructed application render.

`screen_act` clicks physical-pixel coordinates relative to that image or types Unicode text into the captured focused control. It accepts only the latest observation for that task and consumes it once. Stop, Pause, completion, and runtime replacement invalidate those in-memory identities. A new observation is needed for subsequent actions.

The Windows helper checks visibility, foreground identity, process lifetime, focus, bounds, DPI, and a two-minute age limit. It rejects held mouse buttons and modifiers. Clicks also check that the point belongs to the captured root window. Mouse coordinates are normalized over the physical virtual desktop. Typing checks focus between UTF-16 units and submits each down/up pair together. A title change caused by typing is allowed after initial validation; a changed process or focus is not.

The helper runs inside the existing Windows job through durable task admission. Screen input takes an exclusive local resource claim, conflicting with shell and browser dispatch. Stop terminates an in-flight helper. An interruption after it starts or an error after input submission leaves the effect uncertain. A receipt says whether Windows accepted events, never whether the application's requested outcome succeeded.

## Verification and limits

The test creates a disposable WinForms target, captures it, confirms its PID before any test input, clicks the textbox, types Unicode, and verifies the actual textbox change through the target's output file. Reused observation IDs, changed PID, changed focus, changed DPI, and old capture times are rejected. The captured PNG was visually inspected.

The fixture initially inherited a hidden startup window. Foreground identity alone did not establish that its pixels were visible. The fixture now explicitly shows its own window, and the adapter rejects invisible windows. No input was dispatched to another application's window during the failed tests.

This is not continuous observation or arbitrary window takeover. It does not yet select a background application, supply keyboard shortcuts or drag gestures, support secure desktops or elevated application input, or establish semantic target freshness inside a changing application. Physical window checks reduce stale input but cannot prove that a button's meaning has not changed. Mixed-monitor and DPI-transition tests remain open. Partly offscreen windows must be moved fully onto the desktop before capture.

Microsoft documents [SendInput's event acceptance and integrity restrictions](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput) and [per-monitor DPI awareness](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setprocessdpiawarenesscontext). The helper sets its DPI mode before screen APIs. It does not request elevation or bypass Windows input restrictions.
