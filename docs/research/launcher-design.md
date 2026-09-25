# Launcher design references

Research date: 2026-09-24. This records references for the owner's requested redesign, not approval of a finished interface.

## Sourced observations

Raycast places one focused input at the top, with results below. Its compact mode shows only that input when empty and expands when content needs room. The placeholder describes the current input's purpose. [Raycast search bar manual](https://manual.raycast.com/search-bar)

Raycast's 2022 redesign increased the search bar's prominence and separated it from results. It consolidated contextual actions and notifications in a bottom action bar rather than giving each function separate chrome. The illustrated examples use dense, aligned rows and a restrained highlighted selection. [Raycast design article and visual examples](https://www.raycast.com/blog/a-fresh-look-and-feel)

Alfred exposes text size, padding, borders, opacity, and blur as separate appearance controls. It also lets users hide its branding icon, settings icon, result shortcuts, and scrollbar. This demonstrates that decorative chrome and content density need not be inseparable. [Alfred appearance documentation](https://www.alfredapp.com/help/appearance/)

Microsoft's Windows Command Palette has a compact search-box mode that expands for results and nested pages. Its default workflow is opening the launcher with a shortcut and typing immediately. [Microsoft Command Palette overview](https://learn.microsoft.com/en-us/windows/powertoys/command-palette/overview)

Raycast's 2026 implementation uses a shared React/TypeScript frontend with native window hosts. Its Windows section describes native acrylic blur, custom chrome, and startup-flash prevention. Its discussion of animated resizing concerns WebKit on macOS and should not be copied as an Electron Windows implementation recipe. [Raycast technical article](https://www.raycast.com/blog/a-technical-deep-dive-into-the-new-raycast)

## Windows glass constraints

Electron exposes `backgroundMaterial: 'acrylic'` for a transient-window backdrop. The API requires Windows 11 22H2 or newer. Mica is a different material intended for long-lived windows. [Electron BaseWindow documentation](https://www.electronjs.org/docs/latest/api/base-window#winsetbackgroundmaterialmaterial-windows)

CSS blur in an Electron window cannot blur other applications behind it. A transparent browser window also has documented resizing limitations. Consequently, a CSS translucent fill is not proof of a working desktop blur effect. [Electron custom window styles](https://www.electronjs.org/docs/latest/tutorial/custom-window-styles)

## Recommendations for Ada

These are design judgments based on the references and the owner's screenshots, not behaviors prescribed by those products.

- Make the composer the topmost substantial element. Use a direct placeholder such as "Message Ada...". Remove the separate logo/title row, empty-state slogan, shortcut explanation, and permanent implementation-status footer.
- Keep the empty window shallow. Expand downward for draft height and conversation content, with a bounded scrolling history. Preserve a stable top edge while typing so the input does not move away from the pointer.
- Separate messages with restrained row backgrounds or fine dividers and consistent inset padding. Put timestamps in a quiet secondary position. Show pending or failed delivery when relevant; avoid repeating "Saved" beside every successful message.
- Use a centered SVG cross with an explicit square view box and button layout. Font glyph metrics should not determine its apparent center.
- Apply dark native acrylic where supported, then layer a faint cool tint, fine edge highlight, and shallow inner reflection. Let the desktop supply most of the color. Frutiger Aero influence can come from material and light without decorative scenery or large glossy buttons.
- Keep the existing spring character for opening and content expansion. Add a brief local response to submission and restrained control feedback. Avoid idle shimmer, looping movement, and animating every historical message again after reconnect.
- Keep keyboard focus immediately usable during motion. Support reduced motion and a readable opaque fallback when native glass is unavailable.

## Visual acceptance checks

Inspect the actual native window over bright, dark, and detailed desktop backgrounds. A renderer screenshot alone cannot establish how the desktop blur looks. Check the empty state, one short message, adjacent messages, multiline input, long history, offline delivery, and restored draft. Inspect controls at Windows scaling settings as well as CSS pixel size. Verify that opening and resizing produce no white flash, clipping, or blank trailing area.


## Shared control implementation, 2026-09-25

The owner's repertoire requires animated open and close states, stable text during interaction, and real horizontal padding. Ada now applies these rules through shared panels, disclosures and selects rather than styling each settings block separately.

[Motion presence](https://motion.dev/docs/react-animate-presence) retains exiting content until its animation finishes. Ada uses it for panels and disclosures and marks exiting controls inert. [Motion animation](https://motion.dev/docs/react-animation) supports the shared spring and layout selection treatment.

[Radix Select](https://www.radix-ui.com/primitives/docs/components/select) supplies keyboard navigation, focus handling and popup positioning. Ada supplies the glass palette, 12px inner side padding and menu transitions. [Radix animation](https://www.radix-ui.com/primitives/docs/guides/animation) documents retaining elements for CSS exit animations. Dependencies are pinned to Motion 13.4.3 and Radix Select 2.3.7.

Observed during packaged testing: a focused control could scroll an `overflow: hidden` disclosure during its height animation and leave earlier labels clipped. `overflow: clip` prevents that internal scrolling. Keyboard selection tests wait for the option to receive focus before pressing Enter because Radix schedules arrow navigation asynchronously.
