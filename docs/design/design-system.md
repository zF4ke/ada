# Ada design system

Build a compact Windows companion around the owner's current conversation. Keep the input easy to reach, reading comfortable and progress understandable. Use near-black surfaces with Ada's aqua accent.

This guide states current design rules. [Tokens](../../apps/desktop/src/renderer/design-system/tokens.css), [shared components](../../apps/desktop/src/renderer/design-system/components.tsx) and their [CSS](../../apps/desktop/src/renderer/design-system/components.css) supply the implementation. Change shared values there when a refinement applies throughout the app.

## Compose the view

Start with the action or information the owner needs. The launcher keeps one mounted composer above its content, with "Message Ada…" as its placeholder. Preserve its draft, attachments and task target when changing views. The screen-sharing companion has its own compact arrangement with the input below recent conversation.

Use rows, spacing and quiet boundaries. A major settings group may have one outlined surface; its fields do not need nested cards, icon boxes or warning boxes. Show compact settings directly. Give substantial secondary configuration and evidence a named Edit, Details or History destination. Use down-chevron accordions or hidden expandable containers only when the owner explicitly requests them. Value selectors remain ordinary select controls.

Keep chrome brief. Omit tall empty headers, sentimental placeholders, branding in the composer, repeated shortcut hints and permanent implementation footers. Small empty views should shrink. Sustained reading and editing deserve enough room for legible text.

Task-start messages show a short owner-facing sentence as a quiet, single-line task-thread link. Keep detailed execution goals in the task thread. Older records use a bounded first-sentence preview. Reuse the gray link and rounded-rectangle hover treatment used below task answers; no permanent fill.

## Use the shared tokens

The current palette follows T3 Code's neutral hierarchy with Ada's aqua actions and selection. Use semantic roles rather than copying colors into feature styles.

| Role | Current value |
| --- | --- |
| Main surface | `--surface-opaque: #0a0a0a`; glass tint `#0a0a0af5` |
| Sections, fields and menus | `#111111`; row hover `#141414`; control hover `#1e1e1e` |
| Primary, body and muted text | `#f5f5f5`, `#e5e5e5`, `#a3a3a3` |
| Primary action and link | `#b6e0da`, `#bdebe5` |
| Warning and danger | `#dfc99b`, `#ffc0b9` |
| Typeface | Segoe UI Variable, Segoe UI, sans-serif |
| Input, body, controls, status and metadata | 17, 14, 14, 13 and 12 CSS pixels |
| Input and body line height | 24px and 1.55 |
| Spacing | 4, 8, 12, 16, 20 and 24px |
| Control and internal panel radii | 8px and 12px |
| Icon-button target and icon | 36px and 19px |

Concentrate aqua in the immediate action, selection and focus. A selected tab, segment or row keeps its accent on hover; hover feedback applies only to unselected options. Pair state colors with readable text or accessible symbols. Missing data is not zero. Provider and model logos identify their maker, never price or status.

Settings navigation uses `--text-control-size`, matching the adjacent model tabs. Main view headers share `ViewTitle`: 16px semibold text, 24px line height and a 19px icon. Use the same icon in the navigation rail. Apps uses four rounded tiles through the shared `apps` icon. Keep the header row at least 36px high with 20px above it and 24px side insets. Secondary descriptions follow the header instead of changing its title alignment. Compare computed family, size, weight, line height and rendered bounds across every destination at narrow and normal widths. Form controls inherit the UI font; unspecified text inherits the 14px body scale rather than Chromium's 16px default.

Message composers, owner messages and Markdown reading content use `--font-weight-reading: 400`. Keep regular prose distinct from medium-weight UI text and semibold headings and controls. Explicit Markdown emphasis remains visible.

Plain text and URL fields use the shared `TextInput`, including fields inside dialogs. Keep their font, padding, dark surface, border and focus treatment consistent with neighboring settings fields. Give each independent setting its own save state. Queue dependent shortcut writes against the latest saved map, and keep unrelated rows enabled. Pending switches use `aria-busy` without a brief opacity flash.

Alert tones never overlap. Events received during a tone share that sound. Routine alerts only sound and add to the taskbar count, which uses the system UI font on an aqua disc drawn at the display's scale. Reminders are the only alert with a visual notice: Ada's own non-focusing corner popup, with a 30-second countdown that pauses on hover. Windows owns its native edge. Keep native test fixtures silent and turn reminder popups off in their disposable state.

Optional Ada and plugin updates use a count on Recovery, matching Tasks. Availability causes no toast, sound, dialog or forced navigation. Automatic checks read metadata only. Download, access approval, checked preparation and Setup adoption remain explicit actions inside their own destinations.

Group matching desktop and local server updates into one plugin row, retain both destinations in its label and count that row once. Filter out packages unsupported by the destination. Update all downloads plugin packages for one access review, then requests one combined selection per library. Application updates retain their separate Setup review.

The normal side inset is 24px, with 16px after the final content. Give the footer one spacing owner; remove a final child margin or empty-state padding when the container supplies that inset. Compare empty and populated destinations as well as their headers. Preserve equal gutters when controls appear, notices wrap or menus open. Give buttons and helper text an explicit gap; leave at least 12px before a following nested disclosure. Document recurring optical exceptions in the shared component.

## Keep native and renderer geometry separate

Windows owns outer rounding, outline, clipping and shadow. The renderer fills the client area without another outer radius, border or perimeter shadow. Internal panel radii belong to content. [Material handling](../../apps/desktop/src/material.ts) supplies the native backdrop and opaque fallback; reduced transparency and forced colors take precedence.

Use translucency at the window boundary. Inner reading and settings areas need a stable dark ground. Do not add separate glass effects to every section. Native appearance needs inspection over bright, dark and saturated desktop backgrounds.

The [navigation rail](../../apps/desktop/src/navigation-window.ts) is a separate native child window, 56 logical pixels wide with a 12px desktop gap. Its height follows the destination count. Keep that gap uncovered, hide the rail with the launcher and preserve the draft when navigating. Arrow keys move between named controls; Escape returns focus to the launcher.

[Presentation](../../apps/desktop/src/presentation.ts) owns automatic height and manual resizing. Report uncapped intrinsic content and include the native frame difference. At 100% window size, the native height limit is 620px; the chosen size scales that limit within the available work area. Avoid a second fixed renderer limit that prevents tall content from using the selected height. A manually enlarged view fills that height and scrolls internally. New conversation or panel content can resume automatic sizing. Hidden conversation content uses `display: none`.

Keep the top composer anchored during ordinary content growth. Deliberate size adjustments and task-reader expansion move all four native edges around the original center through the shared bounds spring. Clamp to the work area and restore prior bounds when compacting. Center the size-adjustment dialog so repeated clicks stay under the pointer. Preserve the current view, scroll position and draft. Main window and rail move together across displays; avoid snapping them back during a drag.

## Reuse controls and motion

| Component | Required behavior |
| --- | --- |
| `IconButton` | Accessible name, stable hit area, visible focus, pressed and disabled states |
| `TextButton` | Direct action label, optional 16px icon and 8px label gap |
| `SelectField` | Themed trigger and menu, keyboard navigation, typeahead and viewport collision handling |
| Explicitly requested `Disclosure` | Named full-width trigger, expanded state, measured height and inert closing content |
| `Panel` | Shared entry and exit motion while the composer stays mounted |
| `InlineNotice` | Specific problem, readable text and a useful recovery action when available |
| Dialog | Reachable actions, focus containment, Escape and focus return |

Select controls are at least 36px high with 12px side padding and a separate arrow slot. Long labels must not crowd the arrow. A menu inside a dialog must appear in its top layer. Escape closes the menu first and restores its trigger, then can close the surrounding panel.

Use one outline icon family with the shared 24px view box. Icons beside visible names are decorative to assistive technology. Icon-only controls require labels. Keep provider logos proportional and retain adjacent names; their [asset reference](../../apps/desktop/src/renderer/design-system/brands/README.md) records provenance. The app and installer use the original transparent alpha mark in `apps/desktop/assets/ada.svg`.

Settings section headings pair a decorative 18px icon with the visible name and an 8px gap. Service connections use their real brand mark; history, shortcuts, security and other sections use the shared outline family. Group the icon with its heading so wrapped status text cannot separate them. Preserve the neighboring heading typography.

Motion explains a real change. Shared feedback uses 120ms, hover 150ms and press 180ms. Selection backgrounds and requested disclosures use a spring with stiffness 420 and damping 34; native height uses 420 and 38. Panels fade in place; dialogs use a small spring entry. Labels and ordinary glyphs keep their boxes during hover and press. Pin/unpin keeps its intentional tilt. Retarget from the current position and velocity. Stable content must not replay arrival on each refresh. A hidden selection indicator must not animate from zero size when its tab becomes visible. Filtering must not move an offscreen header into view.

For an explicitly requested disclosure, animate measured height when wrapped text or asynchronous data changes. Closing descendants leave the tab order. Stop animation work while hidden. Reduced motion removes spatial effects while preserving pending, selected and error states.

## Conversation and tasks

A saved checkmark means the server retained the input. Keep it distinct from processing and task completion. Ordinary replies follow their source. Delayed task answers arrive at the end with their task link; quiet capture adds no empty reply.

Show actual reply phase, elapsed time and Stop in a compact inline row. Supplied reasoning can expand nearby. Explain retries with the real cause and countdown; do not invent thinking steps. Errors keep the draft and expose relevant recovery.

Keep a delivered task answer stable. Messages and the task thread use the same final Markdown, with a stable answer node and links across unrelated snapshots. Do not replace it with a later automatic summary. Navigation closes dialogs owned by the previous view and releases native modal state before the new view accepts interaction.

Message actions appear on hover or keyboard focus without moving text. Receipts and actions share one slot, aligned with the content gutter. Touch keeps actions visible. Dismissal hides the conversation turn, including its replies; it does not delete memory or stop a task.

Task rows keep the goal, active time and compact actions on one line. Status text appears when width permits; the status icon remains visible. The goal opens the task thread, whose Activity, Summary and Evidence views keep detailed instructions and provenance out of the list. Tasks has All tasks, Active and Scheduled destinations; View dismissed opens its reversible history with the history icon. Keep Stop and Pause visible while work runs. Distinguish queued controls from committed intent and cleanup. Task details disclose progress, waits, files and evidence without a card around every step. Owned children stay under their parent; cap visual indentation after two levels.

An open task thread fills the native window. Keep its normal content gutter, header and scrolling history, with no inset dialog frame, border or second corner radius. Expanded and compact sizes use the same layout. Windows continues to own the outer edge.

Use compact tool rows with a consistent icon, readable name and command or target. Keep arguments and output behind the row itself rather than a separate generic Tool calls label. Closed tool rows have a 32px target and no separator around every entry. Open details gain spacing below their row. Match model proposals to recorded executions by call identity before hiding duplicates; similar tool names do not establish a match. Fetch full results only on demand.

Dismiss uses the Archive icon for messages, tasks and findings. Reserve the trash icon for deletion. The icon change does not change dismissal's reversible hiding behavior.

Standalone task answers use Archive and Restore in the same header action slot as other messages. Their message visibility is independent of the Tasks list. Answers tied to an owner input follow that input's visibility.

Keep answer and dreaming header actions at their compact existing position. Their action strip and icon buttons have no background fill, including on hover, so the control area does not mask nearby text. Preserve keyboard focus indication and keep text stationary as actions appear.

Task answers end with a single-line task link in muted gray. Show a rectangular background with the standard 8px control radius only on hover, keeping the text aligned with the reply. Keyboard focus uses an outline with no background fill. Truncate long instructions with an ellipsis, keep a visible arrow and open the full task thread when the link is activated. Preserve the complete instructions in the accessible name, tooltip and thread. Apply the same link in message history.

When the task link ends a reply, leave one 8px inset between its hit area and the following divider. Avoid stacking its margin with the ordinary reply's larger bottom padding. Replies with delivered files keep their normal content spacing.

Continuous histories load older pages when their boundary becomes visible. Preserve the current record's position when prepending, including at the retained conversation limit. Keep loading markers in the scrolling content, outside sticky toolbars. Failed pages retain loaded content and offer Retry. Latest points down. Record rows that meet divider lines use square hover edges.

Dreaming findings share ordinary reply typography and spacing. Use a compact purple Dreaming label with light text and a dark purple fill. Evidence and Archive sit in the header action slot, visible on hover, keyboard focus and touch, without reserving another row. Keep label text contrast at least 4.5:1.

Memory review shows the actual result summaries before review details. Its usage table distinguishes stored records, owner-task selections and review selections. A record's Processing view links recent selection reasons to task activity. Keep these as observed counts, never confidence or quality scores.

Conversation keeps History, Expand and Archive in stable toolbar positions. Tasks keeps Dismissed in its heading and Expand and Archive in the toolbar. Disable unavailable actions instead of removing them. History follows the current tab; its task view searches hidden goals, waiting reasons, result summaries and delivered file names. Restore changes visibility without changing task execution.

Completed tool rows have no checkmark or status label. Keep completion in the accessible name. Show visible status for running, requested and unsuccessful calls.

Questions remain inline, with radio buttons for one choice, toggles for multiple choices and nothing selected initially. Make the entire option label clickable. Always allow a written answer, require an answer before sending and preserve it after failure. Long questions use the normal conversation scrolling area.

Keep useful content selectable, including messages, errors, logs and paths. Prevent accidental selection and native dragging of decorative artwork and app chrome.

## Settings, memory and costs

Model selection shows identity, available intelligence evidence and price. Keep unknown values distinct from explicit zero prices. State the currency and token unit once. Put source attribution in a short tooltip and avoid implying Ada measured a provider's score.

Model-provider accounts have one Settings location under AI providers, independent of the selected model. Plugin-specific accounts and configuration belong inside the owning plugin. Group each provider's status, key field and action together. Put environment alternatives behind one deliberate setup action. Preserve entered keys on failure and keep required consent inspectable. The shortcut recorder rejects Windows-key combinations and remains open for another choice.

View and Settings section headings use 16px with weight 600, including Sound. Reading uses 14px regular weight; single-line fields use medium weight; controls and category labels use 14px semibold. Supporting text is 13px, metadata 12px. Use the native font files rather than synthetic bold. Use toggles for boolean options. Give provider keys one placeholder and an accessible label; a quiet success tick belongs beside Connected. Keep memory configuration directly visible in its dedicated tab. Closing or switching the panel preserves unsaved drafts in memory, without saving API keys to disk.

Data protection belongs in Memory alongside memory search. Sound uses the speaker icon in its tab and heading; reserve the warning triangle for warnings.

Fit short panels to their intrinsic content. During native window motion, retain existing scrollbars and delay newly needed thumbs until settling. Reserve space for an existing scrollbar during motion, then release it when content fits. Newly needed scrollbars consume no gutter until motion settles. Check the actual scrolling parent, including destination panels and knowledge views.

Memory details separate the original source from interpretation, revisions and processing. Use one coherent reading flow. Connections show directional evidence links with readable labels; position and node size do not express confidence. Challenges need text or line styling as well as color. Page large neighborhoods and use linked rows at narrow widths. Evidence inspection is optional, not maintenance the owner must perform.

The server manager reuses client controls and tokens. Keep one local-device surface and divided peer rows; offline peers remain visible. Refresh reads state and never starts a transfer. Sync has a separate named action and a confirmation listing the affected servers. Explain that closing the manager leaves the server running; manual Stop remains in force.

Costs reports the local ledger, its coverage and unknown accounting. Preserve stale totals after refresh failure with an error and Retry. Never present unavailable cost as free usage. See [models](../guide/models.md), [memory](../guide/memory.md) and [devices](../devices.md) for current behavior.

## Files, sharing and setup

Use the same compact attachment labels across composers, pending and saved messages. Keep filename, file icon and an accessible remove control together. Image previews open below the label row without shifting neighbors; Escape closes them. Measure the full composer and preserve files through hiding, reload and offline delivery. Plain-text paste inserts text; copied files and images attach managed files.

Sharing keeps recent owner messages and Ada replies visible, with the same draft and a quiet Stop sharing action. Warn when the selected source is unavailable. Restore prior window bounds when sharing ends. Local sampling alone must not imply continuous uploading or inference. [Capabilities](../guide/capabilities.md) distinguishes observation from computer control.

Setup uses real UI text and a crisp vector mark. Center the complete content group below the title bar, preserve readable controls at minimum size and let long errors scroll from their first line. Progress follows actual work. Keep installation disabled until existing roles are known; a failed lookup offers Retry. Completion names the application it opens. [Setup](../guide/getting-started.md) and [recovery](../guide/recovery.md) own the operational instructions.

## Verify the whole interaction

Inspect empty, populated, long-text, loading, failed and disabled states. Check narrow and resized windows, keyboard focus, dropdown gutters, hover actions, reduced motion and preserved drafts. Native corners, display scaling and multi-monitor movement require native checks.

Judge the resting screen as well as transitions. A wired control or passing build does not establish a clear composition. Use the [quality standard](../quality.md) and [verification guide](../guide/validation.md), then update the shared rule when owner feedback changes it.

## Current desktop interaction details

Expand sits immediately left of Dismiss in the toolbar. Keep the same upright four-outward-arrow icon in both states and use the selected background while expanded. Labels and tooltips change between Expand window and Compact window. General shows the full shortcut list directly and stores Open expanded separately from the current size. Help text clears both adjacent controls by 16px. Section headings clear the first toggle row by 20px in General, Memory and Sound. Toggle rows center their labels and switches.

Search clear controls are real, named buttons with pointer cursors. Clearing restores focus to the search input. Calendar setup uses a bordered action opening a focused configuration form. Successful launcher actions add no permanent confirmation paragraph; failures remain visible.

Messages, replies, task rows and findings dismiss with a brief fade and 240ms height collapse. The browser interpolates each exit. Batch row measurements before animation writes, and hold intrinsic window fitting until the exits settle. Do not retarget native bounds on every collapse frame or send duplicate settled dimensions. Exiting controls become inert. Reduced motion removes the animation. Stop reply aligns with the right toolbar gutter.

Project icons come from declared local build metadata or favicon links, then common asset paths, then the installed executable. Discovery reads bounded files inside the registered source root and executes nothing. PNG, SVG and ICO artwork stays in the desktop catalog, outside model context.

The sharing timeline previews local captures on hover, focus or touch and marks uploaded frames separately. RGB signatures filter near-duplicates before asynchronous JPEG encoding. Sample thinning preserves time coverage across the session. Frame allowance grows with elapsed sharing time; optional image context remains reducible while the fresh screen and owner source stay exact. Native animation scheduling subtracts per-frame processing time and yields to manual window movement.

The sharing companion uses the same display-paced native bounds animator as expansion. Preserve its original normal bounds through interrupted transitions. Restore expanded mode separately from the companion sizing lock, and let manual movement or resizing interrupt motion. Newly mounted scroll regions inherit the current resize deferral.

Reconcile the native sidebar after it loads and whenever Ada regains focus. Restore its visibility and stacking without taking focus from the composer. Keep it hidden with a hidden or minimized owner and during compact screen sharing; remove lifecycle listeners when it closes.

Computer-use feedback belongs to the interactive task, including the model's next-step decision. Pair the steady aqua edge glow with a rounded status pill, Ada's existing mark and the renderer's 13px control typography at semibold weight. Keep the mark within a 14px box so it supports the text instead of dominating it. Match the `--font-ui` family order, Segoe UI Variable followed by Segoe UI, without choosing a separate Text or Display variant. Check the actual resolved renderer font as well as computed CSS. Center the complete logo-and-label group in the pill. Align the visible glyph bounds with the stroked mark bounds, then lower the text by one logical pixel for the owner-reviewed optical alignment. A centered font line box leaves the text visibly low. Center the mark using its stroked path bounds rather than the SVG canvas margins. Use short state labels, soft aqua highlights and per-pixel alpha so glyphs and pointer edges remain smooth. Keep native overlay colors in `AdaControlAppearance.cs`, matching the shared surface, text and action roles. Respect high contrast and disabled transparency. A separate labeled target marker lasts briefly after pointer actions and never moves the owner's pointer to draw itself. Waiting shows a quiet status without an active border. Stop, Pause, completion and runtime shutdown remove it. Keep all feedback click-through, nonactivating and excluded from supported capture paths. Use static rendering rather than a continuous animation.

## Experimental navigation and appearance

The October 2026 experiment covers every desktop destination and the secondary windows. [The design brief](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/design/experimental-ui-2026-10.md) records its intent; [research](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/research/ada-ui-redesign-2026-10-25.md) records sources and measured limitations. Owner acceptance is separate from implementation and automated checks.

Memory has Library, Imports, Connections and Review destinations. Records and apps open focused reading pages with a named Back action. Preserve the current conversation draft throughout navigation. Use balanced peer navigation at narrow widths, not one stranded tab on a second line.

Library browses every saved record. Connections focuses on relationship, group and experience records and their evidence links. State that difference briefly in each view. Review cadence forms use explicit 16px gaps between fields, explanatory text and their action; narrow dialogs scroll the fields while retaining the header and Save control.

Display settings separate native window size from interface scale. The size stepper scales both dimensions together, with automatic height enabled by default and a fixed-size option. Interface scale applies to text, controls and the navigation rail and is saved locally. Keep Reset reachable at large scales and allow settings content to scroll in short viewports. The segmented volume control is an owner-feedback trial; do not generalize it into the personal UI skill before acceptance.

Plugins use a Runs in filter with All plugins, Ada server and Desktop app. Rows keep their exact host binding. Configuration belongs in each plugin, beside Overview and Access. Reserve an operation status slot so async work does not push the collection. Put byte counts and per-operation controls in the named operation reader.

A palette is validated color data. Use theme changes appearance without enabling executable features, altering grants or preparing code. Current reflects the acknowledged palette. Keep colors when unrelated plugin code is disabled; unavailable or removed palette data falls back while retaining the preference. Use the derived interaction accent for navigation, headings and selected controls. Real success, danger and brand artwork retain their meaning.
