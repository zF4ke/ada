# Smooth Windows desktop interaction

Research date: 2026-09-24. Resolves [Investigate smooth Windows desktop interaction](https://github.com/zF4ke/ada/issues/14) as a mechanism investigation, not proof of delivered visual quality.

## Recommendation

Keep the minimal Electron client and separate server. Treat Windows window geometry, renderer motion, and interaction as one coordinated piece of engineering. Smooth spring expansion remains a product requirement. The lack of a built-in Windows spring API is not grounds to remove it.

Start implementation experiments with actual native bounds following a sampled spring, an opaque frameless window, and explicit renderer transitions. This is a candidate, not a validated winner. Compare it with a bounded rendering area whose native visible and input region follows the animated panel. Retain a narrow Windows-specific implementation option if Electron-level coordination cannot satisfy the experience. Changing the application framework or substantially expanding native code would warrant consultation with the owner.

No application, prototype page, or performance test was built for this research. The local machine reports Windows 11 Home, build 26200. That establishes an available target environment, not animation feasibility or supported Windows versions. No Mac or Linux effort is needed now.

## What the primary sources establish

| Finding | Consequence for Ada |
| --- | --- |
| Electron `setBounds` accepts native window bounds; its optional animation flag is macOS-only. `setShape` is experimental on Windows and excludes drawing and mouse input outside its region. Child windows remain above their parent and do not move with it on Windows. Removing `thickFrame` also removes native shadows, window animations, and edge resizing. | Implement Windows motion deliberately; evaluate shape behavior before depending on it. Choose window ownership and chrome intentionally. [Electron window API](https://www.electronjs.org/docs/latest/api/base-window) |
| The inspected Windows source passes logical bounds into the Chromium widget without using its `animate` argument. It also records bounds while moving or resizing. | A timer supplying intermediate bounds is application behavior, not an Electron native spring. User dragging needs an explicit arbitration policy. [Pinned Electron source](https://github.com/electron/electron/blob/d3067854245cc0c364edd6ce2f3a6aa88e7ec962/shell/browser/native_window_views.cc#L833) |
| Electron documents transparent windows as unsuitable for reliable resizing, and transparent pixels do not automatically permit clicks through. CSS blur does not blur other applications. | Do not assume a large transparent window gives a free-floating panel with correct input. Do not equate transparency with system backdrop material. [Window styles](https://www.electronjs.org/docs/latest/tutorial/custom-window-styles#limitations) |
| Motion's layout animation uses transforms. Scaling can distort children; correction or position-only animation may be needed. Its automatic layout animations are blocked during horizontal window resizing. | Adding `layout` everywhere will not coordinate native spring resizing. Text, the caret, borders, and images need deliberate handling. [Motion layout documentation](https://motion.dev/docs/react-layout-animations) |
| Motion supports physical springs with stiffness, damping, mass, and existing velocity. Duration-based springs have different interruption behavior because they do not incorporate velocity. | Prefer physical springs for interrupted expansion and direct manipulation. Library selection remains open. [Motion transitions](https://motion.dev/docs/react-transitions) |

The source revision above is an inspected development revision, not a selected Electron release. Recheck these paths against the release pinned for Ada. New development code does not override documented transparency limitations or establish behavior on the owner's machine.

## Candidate mechanisms and unresolved risks

### A. Native bounds follow the spring

Proposed sequence:

1. The renderer measures the intended content and sends a semantic size request, not privileged window access.
2. The window coordinator selects an anchor and clamps the destination to the current display's usable area.
3. A spring produces intermediate position and size values. The coordinator rounds consistently, coalesces obsolete updates, and applies native bounds.
4. Renderer elements receive the same transition identity and geometry intent. Explicit transforms, stable text layout, and clipping coordinate the content with the changing viewport.
5. A new request retargets the current position and velocity. Direct user movement cancels competing automatic movement. A hidden window stops its animation work.

This is an engineering proposal derived from the available bounds API. Native resizing can incur content relayout and asynchronous paint; a JavaScript timer is not synchronized proof of smooth presentation. Measure the entire native-and-renderer result, including the border, rather than accepting a high renderer frame count alone. Avoid synchronous IPC and a queued request for every historical animation frame.

Explicit renderer transitions matter here because automatic horizontal-resize layout animation is not available as an assumed coordination mechanism. Keep the input element mounted, preserve selection and composition, and avoid scaling legible text as if it were a decorative image. It may be appropriate to reserve destination layout during a transition, but that needs clipping and interaction tests rather than an unexamined shortcut.

This candidate changes the real window dimensions throughout the motion and avoids a large invisible surrounding rectangle. It has the smallest initial dependency on unusual window behavior. It still must earn selection through measurement and use.

### B. Stable rendering area with an animated panel and native region

An alternative is to allocate enough native space for a transition and animate its visible panel primarily in the renderer. The native drawing/input region must follow what the owner can see. Resize or release spare space after the transition where reliable, or maintain a bounded size if that is the tested design. The whole desktop should not become a permanent invisible window.

This could reduce continuous viewport resizing, but it introduces a second synchronization problem. A renderer panel and its native shape cannot drift apart without clipping content or intercepting clicks outside the visible panel. Shapes also need enough drawing area for their shadows, which complicates exact input boundaries. Rectangular region approximations, native corners, and frame styling must be inspected at fractional scale. The experimental API is a candidate to test, not a guarantee.

Electron can ignore mouse events for an entire window and optionally forward movement. Its documented hover example toggles that behavior. This is not a region-aware replacement that automatically preserves every click, drag, touch, wheel, and focus interaction during animation. Draggable areas themselves consume pointer input unless interactive controls are marked `no-drag`. [Electron custom interactions](https://www.electronjs.org/docs/latest/tutorial/custom-window-interactions)

Do not solve the input problem by making the entire interactive panel non-focusable or by disabling all interaction while it animates. Typing during expansion must remain possible. Test any shape approach with opaque composition too; `transparent: true` should be a demonstrated need rather than the starting assumption.

### C. A narrow native Windows implementation if evidence requires it

Win32 `SetWindowPos` provides explicit geometry and options that preserve activation and z-order. Those flags are useful for a native adapter; they do not supply a spring or guarantee frame pacing. [Microsoft SetWindowPos](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowpos)

Windows composition APIs can animate composed content separately from the application's rendering thread. This is a possible investigation route if measurements expose a limitation in the previous mechanisms. It is not equivalent to animating a live Chromium window with synchronized input. Microsoft also recommends the newer Windows visual layer for modern desktop applications over starting directly with DirectComposition. [Why DirectComposition exists](https://learn.microsoft.com/en-us/windows/win32/directcomp/why-use-directcomposition-), [Microsoft composition guidance](https://learn.microsoft.com/en-us/windows/win32/directcomp/best-practices-for-directcomposition)

Integrating browser content, device recovery, geometry, and hit testing would add substantial work. Do not choose this in advance merely because native code sounds faster. If required, contain it behind the same window coordinator so task execution, memory, and model access remain unaffected.

## UI architecture implications

These are proposed responsibilities, not mandatory classes or a new application framework:

| Responsibility | Owns | Does not own |
| --- | --- | --- |
| Desktop window coordinator | Native windows, geometry, display changes, focus transitions, dismissal, selected motion implementation | Tasks, memory, model calls |
| Renderer interaction state | Input, selection, composition, scroll, local presentation and measured content needs | Native handles or arbitrary operating-system access |
| Shared motion policy | Springs, interruption rules, reduced-motion behavior, transition identity | A new spring for every component |
| Server session API | Durable conversation and work state, explicit stop intent, reconnect/resume semantics | Animation frames |
| Panel identity | Which artifact or activity is displayed, whether it is pinned, restorable placement | An independent copy of the underlying task |

Use a compact conversation entry point with enough room for real reading and work. Internal panels and independent windows can present the same artifact identity; this leaves room for the owner to judge the arrangement later without rewriting task ownership. Use true modals only when interaction must block. Pinned companion windows should remain useful when the launcher is dismissed; their ownership and hiding behavior need a concrete policy.

The server must survive client dismissal. Recreating a renderer should reconnect to work already underway and restore its local view. It must not resend an already accepted request as new work. Explicit stop intent remains durable, including after a crash. UI animation is transient and is never a prerequisite for task progress.

Expose a small validated preload API. Restrict IPC senders and operations, isolate renderer context, and keep tool authority and provider credentials outside page content. Remote research pages or toolkit content must not inherit privileged window-control APIs merely because Ada displays them. [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security)

## Focus, placement, and DPI

Windows limits foreground activation. A background result should not repeatedly force focus; summon and explicit owner navigation can request it. Preserve the previous focus destination across a temporary interaction, but do not promise Windows will always grant a focus request. [Microsoft foreground activation](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setforegroundwindow)

A global shortcut can fail when another application owns it. Check registration and retain a visible way to open Ada. [Electron global shortcuts](https://www.electronjs.org/docs/latest/api/global-shortcut)

Choose a display on summon, then keep a stable anchor while content expands. Do not repeatedly recenter a changing column and move the input away from the owner. Track display removal and changes to usable bounds or scale. Electron distinguishes device-independent coordinates from physical pixels and provides conversion helpers and display events. Use one deliberate logical coordinate system in the client, with conversion at any native boundary. [Electron screen API](https://www.electronjs.org/docs/latest/api/screen)

A window can receive a DPI change when moved between displays or when display scaling changes. Windows supplies a suggested new rectangle. A custom native adapter must cooperate with that mechanism rather than fighting it with stale spring coordinates. [Microsoft DPI-change contract](https://learn.microsoft.com/en-us/windows/win32/hidpi/wm-dpichanged)

## Applying the owner's repertoire

Read in full: `C:/Users/yFake/OneDrive/Ambiente de Trabalho/www/repertoire/README.md` and `design/DESIGN_PRINCIPLES.md`. The PDF and Figma decks have not been visually reviewed in this investigation. No changes were made to the repertoire; it accepts lessons from observed work, not speculative research.

Ada should carry forward its restrained palette, stable typography and layout, visible interaction feedback, object permanence, gentle settling rather than repeated wobble, and reduced-motion behavior. Reusable components and a shared motion policy support these goals. The repertoire's bezier curve is a reference for feel, not a physical spring solver with velocity continuity.

Apply its context-specific lessons with judgment. Its fixed-window, no-scroll guidance came from other programs. Ada needs changing dimensions and sustained reading; it should provide intentional scrolling rather than crush long documents into a fixed small window. Its advice to animate transforms and opacity guides renderer work but cannot itself resize the native window. Current owner requirements take precedence over either literal interpretation.

## Validation required during implementation

Use the same content, geometry changes, and input sequences to compare candidates. These are experiments within the real client work, not a request for another design demo or a lower-quality milestone.

- Record native geometry timing, renderer frames, CPU/GPU cost, input-to-visible-response latency, and settle time at the actual display refresh rate. Include median and tail behavior. Select numerical acceptance budgets after a baseline on the owner's hardware; report visible hitches even if aggregate metrics look good.
- Test typing, selection, IME composition, paste, wheel, drag, and keyboard navigation during expansion, contraction, and immediate reversal. No lost keystrokes, focus theft, or duplicate sends.
- Repeat summon/dismiss and interrupted transitions for long sessions. Confirm no growing queue, accumulating windows, resource leak, stale animation, or increasingly delayed response.
- Exercise 100%, 125%, 150%, and 200% scaling where available, mixed-scale displays, negative display coordinates, a moved taskbar, hot unplug, sleep/resume, and changed resolution. Confirm readable text, reachable controls, correct anchors, and no one-pixel oscillation.
- Inspect the native border, shadow, rounded corners, and content together. For region-based candidates, test clicking and dragging through every invisible area during the entire transition, including clicks entering without prior hover.
- Run with streaming task output and expensive content updates. Keep memory processing, indexing, and tools out of the UI thread. Electron's performance guidance specifically warns against blocking main and renderer work. [Electron performance](https://www.electronjs.org/docs/latest/tutorial/performance)
- Test launcher-to-companion focus, Alt-Tab, native file dialogs, context menus, maximized applications, and shortcut conflicts. Dismissing one view must not hide a pinned working document accidentally.
- Crash the renderer and restart the client during ongoing work. Restore the conversation and draft, reconnect exactly once, and retain explicit task stops. Test disconnected and stalled-server states without freezing input.
- Respect reduced motion while keeping understandable state changes and full functionality. Run packaged builds with developer tools closed; transparency and timing in a development window are insufficient evidence.
- Have the owner judge the actual Windows experience. Passing scripts or replay simulations does not establish that the animation, density, and panel arrangement feel right.

## Remaining decisions

Select the native motion implementation after Windows experiments. Choose detailed panel choreography through the owner's use. Establish supported Windows versions, packaged performance budgets, launch/display policy, and pinned-window lifecycle as part of implementation design. None of these uncertainties require weakening spring motion, task continuity, or the quality bar.
