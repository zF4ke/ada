# Windows window geometry comparison

Research date: 2026-09-26. Target: the repository's Electron 44.4.5 Windows build. Research only; no UI or performance experiment was run for this note.

The subsequent [30 September native comparison](../testing/windows-acceptance.md) records frozen budgets and measured results. The original research and experiment protocol below are preserved. The measured region candidate did not meet the replacement threshold.

## Recommendation

Keep Ada's native bounds spring as the production baseline. Compare a fixed-size window with an animated shape in a disposable fixture before considering a replacement. The shaped approach has real input clipping support, but it changes the ownership of corners and potentially the surrounding material. It is not an equivalent optimization with established visual behavior.

The [design system](../design/design-system.md) assigns the outer corner, outline, and shadow to Windows. Microsoft explicitly excludes windows using window regions or per-pixel alpha layering from native rounded corners, even when an app requests rounding. A shaped replacement therefore requires an explicit design adjustment, not a silent implementation substitution. [Microsoft rounded-corner rules](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/ui/apply-rounded-corners)

## What Ada does today

[`presentation.ts`](../../apps/desktop/src/presentation.ts) integrates one retargetable spring in the main process, with stiffness 420, damping 38, and elapsed time capped at 32 ms. A timer requests a step every 1/60 second. Each step rounds the height and calls `setBounds`, keeping the top position unless the work area requires movement. This requests updates; it does not prove a native compositor frame appeared at each step.

Automatic height is at least 76 and at most 620 logical pixels, further limited by the work area. A direct resize cancels automatic motion until a content revision changes. Reduced motion or a hidden window settles immediately. [`use-content-size.ts`](../../apps/desktop/src/renderer/use-content-size.ts) measures intrinsic content separately from the stretched viewport to avoid resize feedback.

[`material.ts`](../../apps/desktop/src/material.ts) requests acrylic on Windows build 22621 or newer, unless reduced transparency or high contrast is active. Otherwise it uses an opaque fill. The main window is frameless but is not created with `transparent: true`. [`navigation-window.ts`](../../apps/desktop/src/navigation-window.ts) creates a separate child rail and explicitly follows native movement and resizing, leaving the gap uncovered.

## Supported APIs and their limits

Electron 44.4.5 exposes the following contract. The same methods are present in the installed `node_modules/electron/electron.d.ts`.

| API | Windows behavior relevant to Ada |
| --- | --- |
| `setBounds(bounds, animate)` | Changes native position and size. The optional animation flag is macOS-only. Windows spring motion requires Ada to issue intermediate bounds. |
| `setShape(rects)` | Experimental Windows/Linux API. Restricts drawing and mouse interaction to a union of rectangles; events outside fall through. An empty array restores the whole rectangular window. It does not hide the window. |
| `setIgnoreMouseEvents(true, {forward:true})` | Ignores mouse events for the whole window. Forwarding delivers mouse movement to Chromium; it is not a rectangular input-region API. |
| `setBackgroundMaterial('acrylic')` | System-drawn backdrop, including non-client area. Supported on Windows 11 22H2 and later. |

Source: [Electron 44.4.5 BaseWindow contract](https://github.com/electron/electron/blob/v44.4.5/docs/api/base-window.md). These APIs do not promise that repeated shape updates are cheaper or smoother than repeated bounds updates.

CSS transparency alone does not make the corresponding desktop area clickable. Electron also documents limitations for resizing transparent windows and explains that CSS blur cannot blur other applications behind them. A fixed transparent host without native input clipping does not satisfy Ada's requirement to leave unused desktop space usable. [Electron transparent-window limitations](https://www.electronjs.org/docs/latest/tutorial/custom-window-styles#limitations)

The underlying Windows `SetWindowRgn` API clips the window and sends window-position change messages. Region coordinates are relative to the window's upper-left corner rather than its client area. Do not assume native region updates are free of window-manager work. Electron owns its implementation; using this native API directly would add a separate native integration with coordinate and ownership obligations. [Microsoft SetWindowRgn](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setwindowrgn)

Electron distinguishes device-independent coordinates from physical screen coordinates and supplies Windows conversion methods. Record each display's scale factor. Use the appropriate conversion for screen capture and native input rather than multiplying every coordinate by one global scale. The public `setShape` documentation does not explicitly explain all mixed-DPI transformations, so test its actual clipping boundary on the packaged version. [Electron screen coordinates](https://www.electronjs.org/docs/latest/api/screen)

## Two comparable fixtures

Use identical content, fonts, timing, spring parameters, input state, and work-area constraints. Keep the navigation rail separate in both fixtures. Do not combine geometry comparison with a new visual design.

**A. Current native geometry.** Use the existing presentation coordinator and material. Log requested and observed outer/client bounds, step times, settled time, and renderer frame timing. Preserve native resize handling.

**B. Fixed maximum host with changing region.** Allocate the same maximum allowed outer height once. Keep an explicit visible-height value and restrict the host to a matching rectangular shape. Render the content viewport at that visible height instead of letting the maximum viewport stretch it. Use the same spring to update that value and shape. Set the initial shape before showing the window so the entire host cannot flash or intercept clicks first.

Begin B with a rectangular region to establish input and timing behavior. Record its corner/material difference honestly. Adding rows of rectangles to approximate rounded corners introduces another variable and cannot restore Windows-owned rounding. Do not assert that acrylic, outline, or shadow follows the moving region correctly until native captures show it.

There is no documented atomic operation that commits a renderer frame and native shape together. Timestamp renderer updates and shape application with sequence numbers. Prefer one latest pending update over an IPC backlog. Measure visible clipping versus interactive extent during both growth and collapse. A shape that leads can expose unfinished content; one that lags can clip content or intercept clicks outside the visible panel.

B also needs an answer for manual resizing. Its visible bottom edge is not the fixed host's bottom edge. A custom resize grip or an explicit transition back to actual native bounds is additional behavior that must preserve the user's existing resize interaction. Do not mark B equivalent while that behavior is absent.

## Minimal comparison protocol

Run only disposable windows and data after other native input or UI verification has finished. Record Windows build, Electron version, display dimensions, scale, refresh rate, GPU, power mode, material mode, and the tested commit.

1. Warm each fixture once. Alternate A/B order for three runs each, with ten expansion/collapse cycles per run. Use identical fixed targets, such as 76, 260, and 620 within the actual available work area. Include retargeting during motion.
2. Run a separate realistic sequence with messages arriving, multiline input, model-panel open/close, and an asynchronous disclosure. Keep focus and draft text constant, type during growth, and verify caret/selection continuity.
3. Collect main-process step intervals, bounds/shape-call counts and duration, renderer frame intervals, settlement time, and process CPU/memory. Report median, p95, worst stall, and raw samples. Renderer `requestAnimationFrame` timing measures renderer scheduling, not native desktop presentation.
4. Capture the native desktop at the display's available recording rate over light, dark, and detailed backgrounds. Include all four corners, outline, shadow, and navigation gap. Retain representative slow-motion clips and screenshots. A web-content screenshot omits the native boundary and cannot settle this comparison.
5. Place a disposable clickable sentinel window behind the unused part of B's maximum host. Click and scroll below the visible bottom at rest, during growth, and during collapse. Verify the sentinel receives the input and Ada does not. Repeat inside the visible panel to verify the opposite. Do not use an unrelated owner application as the input target.
6. Test hide/show during motion, manual bottom resize, dragging, keyboard focus, dropdowns near the visible bottom, reduced motion, opaque fallback, and high contrast. Native clipping does not remove hidden DOM controls from keyboard or accessibility navigation. Hidden or closing content must remain inaccessible by the existing disclosure rules.

Before changing production, repeat on available 100%, 125%, 150%, and 200% scaling and across differently scaled monitors. Include a smaller work area, negative monitor coordinates, and a display removal while open. Mark unavailable hardware cases untested. Changing a test flag is not evidence of real mixed-DPI behavior.

## Decision rule

Correct input boundaries, focus, usable resizing, accessibility, and visual edges are prerequisites. Reject a candidate that wins renderer timing but clips text, loses native quality, or blocks unused desktop space.

Choose B only if repeated native recordings and timing show a meaningful improvement on the actual machine and it meets those prerequisites. If A has isolated stalls, first use its trace to determine whether content layout, repeated identical integer bounds, rail synchronization, or native resizing accounts for them. These are candidate causes to measure, not diagnosed defects.

Until the experiment exists, the defensible result is that both APIs are available, while native bounds best matches Ada's accepted edge ownership. No measured performance winner is established by this research.
