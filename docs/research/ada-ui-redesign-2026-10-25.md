# Ada UI redesign research

Researched 25 October 2026 against first-party documentation and Ada's source. This supports an experimental redesign, not a replacement for rendered testing or owner feedback. The personal-ui skill remains unchanged until the owner accepts transferable improvements.

## Recommended direction

Keep Ada's native Segoe family, dark neutral reading areas and aqua actions. Give the interface more visual weight through stronger labels, clearer section hierarchy and heavier icons. Keep words and glyphs stationary during routine control feedback. Concentrate movement in selection indicators, switch thumbs, progress and real changes in content size.

The important change is how elements relate. A heading identifies a group. A row names an object. A badge explains its state or execution location. A filter changes the collection. A configuration action opens the form owned by that object. Spacing, alignment and behavior should express these relationships before extra borders, cards or animation are added. This is the design proposal for Ada, rather than a claim that research establishes one universally correct layout.

## What the current source establishes

The following are code observations, not a measured diagnosis of every reported stutter:

- [Shared tokens](../../apps/desktop/src/renderer/design-system/tokens.css) set body text to 14px, controls to 13px, status text to 12px and metadata to 11px. Press feedback lasts 220ms with an overshooting easing curve; arrival lasts 320ms.
- [Shared components](../../apps/desktop/src/renderer/design-system/components.css) use a 1.6 stroke in the 24-unit icon grid. Generic pressed icon buttons rotate their glyph by 17 degrees and scale it to 1.06. Pressing scales the entire icon button to 0.90 and text buttons to 0.97. Message actions translate 4px on hover; messages and notices arrive from a 6px vertical offset.
- [Plugin hosting](../../apps/desktop/src/renderer/plugin-host.tsx) already supports compiled, declarative and sandboxed plugin-owned forms. The redesign can change where these forms are reached while preserving their binding and action checks.

These rules directly explain some intended movement the owner dislikes. Frame timing, native resizing and any unintended layout jumps still need separate traces. Removing the transforms alone does not prove that animation is smooth.

## Typography and icon weight

Fluent's web type ramp includes 14px/20px body text, a semibold version at the same size, and 16px/22px semibold subtitles. Its hierarchy uses weight and alignment as well as size. [Fluent typography](https://fluent2.microsoft.design/typography)

Microsoft recommends one UI font family and identifies Segoe UI Variable's weight and optical-size axes. In HTML, the family must be named explicitly; optical scaling is automatic. Its documented regular and semibold weights are 400 and 600. [Windows typography](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/typography)

Proposed Ada starting values, to tune in the real renderer:

| Role | Proposed treatment |
| --- | --- |
| Reading text | 14px with 20px to 22px line height, weight 400 or 500 after visual comparison |
| Settings labels, navigation and action labels | 14px/20px, weight 600 |
| Section heading | 15px or 16px, weight 600 |
| Secondary explanation | 13px/19px, weight 400 or 500, readable contrast |
| Timestamp and incidental metadata | 12px/16px, tabular digits where appropriate |
| Outline actions | 18px glyph in a stable 32px or 36px target, approximately 2.0 to 2.25 stroke in the existing 24-unit grid |

The exact numbers above are a proposal. Do not make every paragraph semibold, simulate bold with text shadows, or animate font weight on hover. Stronger functional labels should make reading easier without flattening the hierarchy.

Fluent provides regular and filled icon treatments. Filled icons are intended for selection and small places needing more weight. It also distinguishes system symbols from product artwork. Use one coherent system family and preserve real brand logos rather than recoloring them to match status. [Fluent iconography](https://fluent2.microsoft.design/iconography)

Lucide's own guidance documents a default stroke width of 2 and notes that strokes normally scale with icon size. Thus a thin 24-unit drawing becomes thinner again when displayed at 16px or 18px. Compare actual rendered strokes, not only the CSS number. Importing a new library is optional; a consistent correction to Ada's existing family can be enough. [Lucide stroke width](https://lucide.dev/guide/react/basics/stroke-width)

WCAG requires ordinary text contrast of at least 4.5:1. Its guidance explicitly warns that thin, anti-aliased text can look fainter despite a nominal pass. Stronger strokes or additional contrast can improve this. [Text contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html) Meaningful control symbols and state indicators need 3:1 against adjacent colors; the non-text guidance gives the same warning about very thin lines. Keep selected, failed and pending states understandable through text or shape too. [Non-text contrast](https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html)

## Motion that preserves relationships

Fluent recommends quick fades for top-level navigation instead of sliding large pages. It ties duration to distance and size, and treats motion as a way to explain a real change. This fits Ada's compact settings better than replaying arrival across every field. [Fluent motion](https://fluent2.microsoft.design/motion)

For the experimental implementation:

- Keep text, icons and click targets fixed during hover, press and selection. Animate their background, border, color or a separate selection indicator. Remove the generic rotation from every pressed icon.
- Use a short in-place fade for Settings destinations. Start around 120ms to 180ms and compare rapid reversals. This is a tuning range, not a Fluent requirement.
- Give a switch thumb one continuous movement inside a stationary track. Keep the label outside the moving element.
- Preserve the same action slot when pending state replaces an icon with a spinner. Reserve its dimensions before the request starts.
- Let a real dismissal or panel-height change move surrounding content once. Measure first, then write styles together; do not run competing height, layout-transform and native-window animations over the same change.
- Mount progress and selection at their current value. A reopened view must not animate from a false initial state or re-run its entry because polling refreshed the data.

Google's browser guidance explains that geometric animation can trigger layout and paint, while transform and opacity can often stay on the compositor. It also warns against indiscriminate layer promotion. Compositor-friendly movement is not automatically desirable movement; stationary text with a fading background can satisfy both concerns. [Animation performance](https://web.dev/articles/animations-and-performance)

Read layout values in a batch before writing them. Alternating geometry reads and style writes can force synchronous layout. Use traces to distinguish that from expensive painting, native window work or a slow task response. [Layout thrashing](https://web.dev/articles/avoid-large-complex-layouts-and-layout-thrashing)

Honor reduced motion in CSS, renderer animation code and native bounds transitions. Preserve a clear pending indicator when movement is removed. WCAG's interaction-animation criterion is AAA and allows nonessential movement to be disabled; it is not a mandate to remove every animation from ordinary mode. [Interaction animation](https://www.w3.org/WAI/WCAG22/Understanding/animation-from-interactions.html), [prefers-reduced-motion](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/At-rules/@media/prefers-reduced-motion)

## Plugin discovery and configuration ownership

Tabs represent peer views of related information; a button starts an action. Fluent advises short, conceptually parallel tab labels. A filter describes a subset of the same collection, which is a better model for the current host switch. [Fluent tablist](https://fluent2.microsoft.design/components/web/react/core/tablist/usage)

Proposed plugin library structure:

1. Keep one Plugins destination with search, a visible filter label and a result count.
2. Use a `Runs in` filter with `All plugins`, `Ada server` and `Desktop app`. A server can run on this PC, so mixing `Server` and `This PC` as if both were physical locations is misleading. Include the actual server or device name when available.
3. Give each result a stable plugin identity, short purpose, enabled state and execution-location label. The filter must not silently change the connection target or action authority.
4. Open that plugin's own detail page for configuration. Put its account connection, API setup, options and recovery actions there. Use `Settings` as a direct action, or as one peer destination beside Overview and Access when those pages have enough content.
5. Keep model-provider credentials, app behavior and other Ada-wide settings in Ada Settings. Remove duplicate plugin configuration forms from General and Connections. A search result may link to the owning plugin page without creating a second editor.

VS Code gives extensions a configuration contribution with named categories, unique setting IDs and schema-described controls. It also lets people find an extension's contributed settings from that extension's details. These are useful precedents for ownership and discoverability, not a reason to copy VS Code's entire central Settings structure. [Configuration contribution](https://code.visualstudio.com/api/references/contribution-points#contributes.configuration), [extension settings](https://code.visualstudio.com/docs/configure/settings#_extension-settings)

Moving a form must preserve credentials, unsaved drafts, consent, validation, exact host binding and disabled-plugin recovery. A plugin page can expose Configure while disabled without executing the plugin or enabling new access silently. Any management-host operation should remain explicit and use the existing validation path. This follows Ada's plugin architecture and the owner's request, rather than a claim established by the VS Code precedent.

## Theme selection, authors and consistent accents

The owner subsequently reported another unclear relationship. Enabling a theme package does not apply its theme, yet the additional Apply action is hidden in Details. A theme result should show its preview, name, author and a direct `Use theme` action together. Replace that action with `Current theme` only after the actual theme state confirms success.

The follow-up design deliberately separates passive palette choice from executable activation. Ada's [palette validator](../../packages/protocol/src/theme.ts) already restricts contributions to allowed color roles with HEX values and rejects artwork. Selecting those installed values need not enable tools, hooks, executable entries or source patches from the same package. A feature toggle should control those functional contributions. It should not remove a palette that the owner explicitly selected.

There is a first-party precedent for loading theme data without an extension program. VS Code's [official theme sample](https://github.com/microsoft/vscode-extension-samples/blob/main/theme-sample/package.json) declares theme files without a `main` entry or activation events. Its [ColorThemeData implementation](https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/themes/common/colorThemeData.ts) loads theme resources, parses their data and converts color values rather than invoking a theme-provided program. This supports the data/code separation. It does not establish that VS Code exposes themes from disabled extensions, or that its full lifecycle should be copied into Ada.

For Ada, use these explicit relationships:

| Package contribution | Visible controls and result |
| --- | --- |
| Palette only | `Use theme`, then `Current theme`. No separate feature-enable toggle or hidden Apply step. |
| Palette plus functional features | Palette choice remains independent. `Enable features` and `Disable features` govern code and its normal access or build review. |
| Selected palette whose package is uninstalled or fails validation | Use the default appearance and expose the retained selection or failure state accurately. |
| Selected palette whose unrelated code is disabled | Keep the chosen appearance. Do not label the palette inactive solely because features are off. |

This changes the earlier active-only theme fallback rule intentionally. The installed immutable package reference and theme ID still identify the chosen palette. Selection must read validated installed data directly without starting the plugin or changing executable selections, grants or source composition. Package removal and invalid data still make that palette unavailable. Do not extend the exception to arbitrary CSS, URLs, fonts, scripts or structural styling.

VS Code's theme picker allows a person to preview a theme while navigating the list, then select it explicitly; the chosen theme is stored as the active user setting. This is a useful precedent for distinguishing preview from committed selection and keeping the decision beside its visible result. Ada need not copy its keyboard-only presentation. [Theme selection](https://code.visualstudio.com/docs/configure/themes#_color-themes)

Author attribution should be ordinary package metadata, displayed as a byline near the name and included in details. Preserve older packages that do not supply it. Do not treat an author string as a verified identity, signature or safety assertion. VS Code distinguishes a publisher identifier in the manifest from its separate publisher-verification process, which checks domain ownership and additional criteria. Ada's package integrity receipt is another distinct fact. [Extension manifest](https://code.visualstudio.com/api/references/extension-manifest), [publisher verification](https://code.visualstudio.com/api/working-with-extensions/publishing-extension#verify-a-publisher)

Fluent separates neutral, brand and semantic color roles, then uses alias tokens to apply those roles consistently. This supports deriving themed action, selection, focus and navigation colors from shared semantic roles rather than scattering fixed aqua values. Preserve the meaning of warning, danger and success colors, and preserve authentic provider artwork. [Fluent color](https://fluent2.microsoft.design/color)

For Ada, theme acceptance should cover the main content, detached navigation rail, plugin pages, menus, focus rings, selection indicators and the server manager. Include native computer-use feedback where it is intentionally part of the theme. Orchid should not leave an unexplained cyan navigation state simply because that window uses a separate stylesheet or receives theme updates later. Test initial load, switching, reopening, failure and default fallback across all participating windows. These are proposed checks for the reported inconsistency, not a claim that the propagation defect has been isolated in this research.

## UIArc and the reference collection

The owner supplied [UIArc](https://uiarc.dev/) and a local design repertoire. UIArc is a first-party component reference, not measured usability evidence. Its [tabs](https://uiarc.dev/components/tabs) show a shared selection indicator and distinguish peer panels from compact value choices. Its default panels also slide and change height, so copying the component unchanged would preserve movement this owner dislikes. Adapt the relationship and keyboard behavior while keeping Ada's panel text still.

UIArc's [switch](https://uiarc.dev/components/switch) separates the moving thumb from its label and documents keyboard semantics and reduced-motion behavior. Its elastic press effect is optional inspiration. Test a restrained thumb movement before adopting stretch or bounce. The [license](https://uiarc.dev/license) separates MIT free components from paid Pro material. Check the exact copied component's license before adding source. No new dependency or installation was needed for this research.

The parent design pass inspects the local repertoire. References should inform composition and transitions, but a screenshot cannot establish timing, keyboard behavior or performance. Do not promote a gallery pattern into the personal-ui skill merely because the first preview looks attractive.

## Verification before owner acceptance

- Compare real resolved fonts and computed sizes across Messages, Tasks, Settings, Memory, Plugins, the server manager and Setup. Capture the resting state as well as transitions.
- Exercise long names, wrapped descriptions, pending and failed actions, disabled plugins and unavailable hosts. Keep substantive content selectable and drafts intact.
- Record control bounds before, during and after hover and press. Labels and glyph centers should remain stable unless their movement communicates the action itself.
- Trace rapid view changes, dismissal, asynchronous height changes and window expansion. Compare frame intervals and duplicate native resize requests with the prior version. Do not infer physical smoothness from a screenshot or average FPS alone.
- Check keyboard focus, Escape, focus return, minimum supported window sizes, scaling and reduced motion in disposable windows that preserve the owner's foreground input.
- Verify plugin configuration is reachable from the selected plugin, absent as a duplicate editor in General or Connections, and still bound to the correct host after filtering or switching servers.
- Choose a theme from its visible result without searching Details for Apply. Verify that the active label follows committed state and that no stale cyan accent remains after selecting Orchid. Applying a palette must leave executable selections and grants unchanged; disabling unrelated code must retain it; uninstall must trigger the documented fallback. Check author attribution separately from integrity and permission state.

Acceptance is the owner's response to the working redesign. Only then should transferable preferences be proposed for the personal-ui skill.
