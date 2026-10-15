# Archived design feedback

Snapshot retained on October 15, 2026. This document preserves earlier guidance and dated experiments, including superseded behavior. Use the [current design system](../design/design-system.md) for UI work.

# Ada design system

## Server management

The server manager and compact Devices view use the client tokens and shared icons, buttons, selects, notices, and disclosure motion. Keep the canvas near black. Use teal for selected navigation, connection state, and the main action. Icons sit directly beside labels.

Use one outlined surface for this PC's identity and knowledge totals. List peers as rows separated by hairlines; expand a row to reveal its schedule and actions. Avoid nesting another card inside it. Distinguish client, server, and client + server roles with labels and icons. Offline devices stay in the list.

The larger window uses a quiet sidebar and a scrollable content area. Its title bar is draggable; controls are excluded from dragging. Window resizing must expand the content viewport. Use the existing 8px control and 12px panel radii. Respect reduced motion for page changes, disclosures, switches, and sync indicators.

Keep status text tied to an actual state or problem. Startup settings explain that closing a management window leaves the server running. Stop and start are explicit actions; stopping the server must suppress automatic restarts until the owner starts it again.

This is the working guide for designing Ada. The owner accepted the compact dark-glass direction on 2026-09-24, then reported that later configuration views felt cluttered and too glassy. Keep the compact launcher shape while reducing material effects inside it.

## Character

Ada is a focused desktop companion. The main input leads; useful content appears close to it. The outer window can show the desktop through a dark tint. Reading and settings areas need a stable dark ground so wallpaper colors do not compete with text.

Keep the Raycast-like compact layout, dark mode, and modern glass. The owner's tentative Frutiger Aero reference informs reflected light, material depth, and restrained gloss. It does not prescribe scenery, ornamental bubbles, or a retro theme. Let the real desktop contribute color through the native backdrop.

The main window is nearly neutral black, as in the owner's reference. The renderer tint is mostly opaque, with only a faint reflection near the top and a little desktop color visible through the acrylic. Navigation and reading panels share that base so opening a view does not jump to a different gray.

The owner explicitly rejected the branding icon, tall empty header, bottom composer, loose message spacing, sentimental placeholder, newline hint, and permanent implementation-status footer. Do not reintroduce these as default chrome. Use "Message Ada…" for the main placeholder. Operational problems appear when relevant.

## Design a new view

1. Name what the owner needs to do or understand in this view. Put that action or content first.
2. Start with the existing top input, content rows, and contextual controls. Give sustained reading or editing enough room. Compactness must not force tiny text or cramped documents.
3. Reuse semantic tokens and existing components. Add a component when it has its own interaction or a repeated visual responsibility. Avoid copying styles into each feature.
4. Define empty, loading, ready, pending, error, disabled, hover, pressed, and keyboard-focus behavior where applicable. Empty views should collapse instead of filling space with a slogan or invented suggestions.
5. Explain any motion through the change it represents. Keep the input, focus, selection, and draft stable throughout.
6. Inspect the actual Windows build with realistic content and desktop backgrounds. Record owner feedback and update this guide when a design decision changes.

Future model selection, tools, and artifact views should feel related through these rules. Their exact layouts are still open. Do not present an unbuilt component as an established pattern.

## Materials and edges

| Layer | Treatment | Purpose |
| --- | --- | --- |
| Native window | Windows acrylic under a nearly black tint, native rounding, outline, and shadow | Separates Ada from the desktop |
| Content surface | Nearly solid dark tint, no separate glass treatment per section | Keeps text readable as the background changes |
| Composer | Very shallow top reflection | Establishes the primary interaction |
| Content rows | Fine horizontal dividers and a subtle hover fill | Separates adjacent messages without a card around each |
| Primary control | Muted pale teal glass highlight | Identifies the immediate action |

Use translucency once at the window boundary. Give major settings sections a quiet dark ground, a small bare icon, and a clear title. Separate nested controls with spacing. Avoid icon boxes, reflective cards, and repeated borders at every level. Show compact settings directly; use disclosure for substantial optional detail. A version label, an empty schedule section or a short transfer action does not need an accordion. Show a technical value only where it helps a choice. On narrow windows, each model stays one compact row: identity and a small index label at left, price at right.
Nested setting rows change text and icon color on hover. A filled hover rectangle makes the icon and divider look like separate blocks.

Rounded memory selection rows use a small gap instead of a full-width divider beneath their corners. Keep equal vertical spacing around an inline failure. A form's save and test actions share its field inset. Show Save changes for an edited active model and a selection action for a different model; an unchanged model needs no repeated selection button. Name sampling choices by their effect, such as runtime defaults or publisher-recommended settings.

**One owner draws the outside edge.** Windows owns native-window corners, outline, clipping, and shadow. The renderer paints to the client edges and adds no competing outer radius, border, or inset perimeter shadow. A previous 12px CSS frame inside the native rounded frame produced the visible doubled corner and exposed crescents. Native sizing must include the difference between client and outer bounds.

The panel-radius token is for content inside a window, such as a future popover. It is not the operating system's window radius. An embedded view without a native frame may need its own surface boundary; make that ownership explicit.

Microsoft documents the system-owned rounding and frame behavior in [rounded desktop corners](https://learn.microsoft.com/en-us/windows/apps/desktop/modernize/ui/apply-rounded-corners). Keep that native boundary separate from renderer geometry.

Use an opaque fallback when acrylic is unavailable or transparency is reduced. High-contrast settings also take precedence. Check text and controls over bright, dark, saturated, and detailed backgrounds. A renderer screenshot does not establish native desktop appearance.

## Typography and spacing

Use Segoe UI Variable with Segoe UI and sans-serif fallbacks. Ada's workhorse interface uses one family. Establish hierarchy with position, weight, and contrast before introducing another size or font.

| Role | Current baseline |
| --- | --- |
| Main input | 17px, 24px line height |
| Message body | 14px, 1.6 line height |
| Inline status/error | 12px |
| Timestamps and receipts | 11px, tabular numerals |
| Spacing scale | 4, 8, 12, 16, 20, 24px |
| Main horizontal content inset | 24px |
| Compact control | 32px square with an 18px icon |
| Control corner radius | 8px |
| Internal panel corner radius | 12px |

These are CSS pixels. Native bounds use Electron's device-independent coordinates. Test operating-system scaling rather than multiplying layout values manually.

Use optical adjustments where they improve alignment, such as the current 18px row inset or 10px control gap. Document recurring exceptions instead of growing an arbitrary second spacing scale. Long text wraps; secondary metadata should not squeeze the main content into an unusable column.

## Color and emphasis

Use semantic roles from `tokens.css`: primary/body/muted text, warning, danger, success, divider, surface, control, and action. The material's backdrop changes; semantic meaning should not.

Teal is the restrained action accent. Warning and danger colors are reserved for actual states. Pair state color with text or an accessible icon. Missing data is not zero, and uncertainty is not a failure color by default. Do not add decorative badges or repeated status labels to make an otherwise quiet view look busy.

The server manager starts at 900 by 650 logical pixels, with a 48px title bar, a 156px navigation column, and 24px content insets. Small data sets should fit without scrolling at the 740 by 540 minimum size. Keep the local device compact, with its role and address in separate text slots and a short line of storage figures. Avoid punctuation chains such as a plus sign or middle dot between role and address. Use bare state icons beside readable text, with restrained teal on the icon for an available connection. Do not add dots, pills, or boxes around each status.

Refresh reads device and Tailscale state. It never initiates a transfer. Show its activity on the existing refresh icon until the request finishes. Keep Sync all as a separate named action with a connection icon when paired servers exist. Manual synchronization opens a confirmation dialog listing exactly the servers that will exchange knowledge. Cancel and Escape return focus to the original action. No transfer starts before confirmation. Keep each device's identity, address, status, and sync receipt inside one hover area, with an 8px bottom inset. The highlight must not stop between the address and receipt. API key forms place the field and its save action on one row, preserving the key if saving fails. Connection information belongs in the device row; secondary configuration stays behind disclosure.

## Components and behavior

| Component | Rule |
| --- | --- |
| `Icon` | Shared 24px view box, consistent outline stroke, centered by geometry |
| `BrandIcon` / `ModelBrandIcon` | Bundled maker/provider logo, 28px in model rows and 16px in compact controls; retain the adjacent name |
| `IconButton` | Required accessible label, quiet or primary treatment, stable square hit target, explicit hover/press/focus/disabled states |
| `MessageRow` | Readable content column, shared receipt/action slot, clear divider, brief arrival transition |
| `Disclosure` | Full-width label with a right chevron, spring expansion, inert closing content, stable focus |
| `section-card` | One quiet boundary for a major settings section; icons sit directly beside titles without a second box |
| `SelectField` | Label above a 36px control, 12px inner side padding, separate arrow, keyboard and typeahead support |
| `Panel` | Shared enter/exit motion; native geometry still owns window height |
| `InlineNotice` | Relevant warning or error with a useful recovery action when one exists |
| Main composer | One mounted textarea, direct placeholder, multiline growth, nearby primary action and dismiss control |

Use a quiet checkmark and timestamp for acknowledged input. Keep pending and failed delivery explicit. Preserve entered text through errors. A saved receipt does not mean the requested work completed.

The thinking row uses an unboxed sparkle and a slow light sweep through its label. Reduced motion keeps both still. Warning symbols align with the text center, including notices with a recovery button.

Saved inputs can be dismissed from the launcher with a row control revealed on hover or keyboard focus. The receipt and action group share one grid slot, both aligned 24px from the row edge. Hover and keyboard focus exchange their opacity without moving or rewrapping the message. Touch input keeps actions visible. Do not reserve invisible buttons after the timestamp or let an action touch the window edge. This is local view state, not deletion, cancellation, or a queue operation. The bulk control dismisses all saved messages; the oldest completed messages leave the view after 30 newer saved messages. Unacknowledged inputs retain their delivery status and cannot be hidden this way.

Use icons where they help identify a model, provider, or action. Model rows show the maker's logo; the connection form shows the access provider's logo. Keep the serving endpoint in route text so these identities remain distinct. Preserve each logo's proportions and original colors; render monochrome marks light against the dark glass. Use a neutral model icon when no mark is available. The small [local asset set](../../apps/desktop/src/renderer/design-system/brands/README.md) includes its source and license.

Action icons use the shared outline set. Refresh, connection, test, and stop controls retain direct text labels, with 14px icons and a 6px gap. Icons beside names are decorative to assistive technology; icon-only buttons require a label. Do not replace important names with logos or add a branding icon to the main composer. Brand color identifies a maker, never price, selection, or status.

The top input is the entry point. History grows below it, then scrolls within a bounded area. Dismissing the window preserves work. New surfaces must respect that continuity rather than creating separate copies of task or artifact state.

## Composer attachments

Dropped and pasted files appear as compact labels below the draft. Keep the name and a small bare file icon together. Use a separate remove control with an accessible name. Image labels use a dim, blurred thumbnail behind the text. Hover or keyboard focus opens a larger preview below the label row; it must not move neighboring labels sideways. Escape closes the focused preview. Respect reduced motion.

Use the same attachment component in the main composer, screen-sharing composer, pending messages, and saved messages. Preserve attachments through hiding, reloads, and offline delivery. The main window measures the entire composer, including previews. Plain text paste still inserts text at the cursor. Pasted images and copied Explorer files attach as files.

The current limit is 20 files per message, 20 MB each. Files are copied into managed storage and verified before acceptance. Saved messages retain their attachments as linked memory assets. Current-message images reach image-capable models directly, within a combined 20 MB image budget. Text excerpts share a 32,000-character budget; other files remain available to task import tools. Unsupported, deferred, or missing content must be identified rather than described as seen.

## Motion

Native content expansion uses one retargetable height spring, currently stiffness 420 and damping 38 with unit mass. Retarget from the current position and velocity. Preserve the top input's position unless fitting within the display requires movement. User resizing takes priority. Stop animation work while hidden.

After a manual resize, the current view fills the chosen client height. The model panel and conversation own their scrolling. A hidden conversation must use `display: none` even though its visible layout uses flex. Do not put a fixed height cap on content inside a larger window; cap only the automatic window-size request. Keep intrinsic content measurements separate from the stretched layout to avoid resize feedback. Dismissing the window returns it to automatic sizing for the next opening. Nested notices align with their section edge rather than adding the global inset a second time.

Renderer baselines are 140ms for control feedback, 180ms for hover, 220ms for press response, and 320ms for content arrival. Use transform and opacity for local effects. Messages enter by 6px and fade in; buttons compress slightly under a press. Stable keyed content must not replay its arrival animation on every update.

Panels and disclosures use the shared renderer spring, stiffness 420 and damping 34. Panels enter by 8px and fade in over 180ms; they leave by 4px over 120ms before unmounting. Their composer stays mounted and stationary. A single shared selection highlight travels between model rows. The panel background tint changes over 280ms. Disclosures animate measured height and use `overflow: clip`, not a hidden scroll container: focusing a field during expansion must not scroll away its labels. Closing content is inert.

Dropdowns use the shared `SelectField`, with Radix handling keyboard focus, typeahead and viewport collisions. The menu uses an opaque raised charcoal surface so it reads as a menu against the black panel. Options retain their leading icon and a separate selected check. The menu opens from its trigger with a 260ms scale/fade and closes in 120ms. Leave at least 12px between the arrow and the control edge, independently of the text length. Preserve the same spacing on the menu items. Escape first closes the dropdown and restores its trigger focus; another Escape can close the surrounding panel. Reduced motion disables these animations.

Use motion to communicate expansion, arrival, dismissal, or direct manipulation. Avoid idle shimmer, repeated wobble, and effects added solely to make a view busier. Reduced motion skips spatial transitions while keeping all functions available. Exact tuning remains subject to owner use and Windows performance checks.

Open at 22% of the active display's work-area height. Grow with conversation content using the native height spring, up to 620 logical pixels and the available display height. Scroll content after the limit. A manual resize lasts until new conversation content or a panel change resumes automatic sizing. Keep the top composer anchored while panels expand.

Let the main window and its navigation rail cross a monitor boundary together during a drag. Fit them back into a display on reveal or display changes, not on every move or content-height update. The composer scrollbar uses a subdued thumb and a transparent track.

Ada's reply surface mixes a little white into the owner's message surface. Keep the owner's surface token unchanged. The current tint is an owner experiment and can change after visual review.

## Writing and disclosure

Use sentence case, direct labels, and concrete errors. "Message Ada…", "Retry", and "Waiting to send" are appropriate. "A thought, a note, a place to begin…" was rejected.

Keep the model list to identity, intelligence and price. Show the intelligence score actually reported by OpenRouter even when optional benchmark metadata is absent. Use a dash only when no score is published. Put the source in a short tooltip; do not invent a version or imply Ada measured the provider. State USD per million input/output tokens once in the column heading. Zero prices stay explicit zeroes; unavailable prices are not zero. Do not add a separate score/pricing explanation section.

Opening the picker refreshes metadata. Focusing or clicking the composer closes it with its exit animation; omit separate Refresh and close buttons. The picker replaces the chat while open. Put memory search, provider connection, and keyboard shortcut in separate section cards, with the shortcut after the connection. Leave at least 12px between an action row and the next nested disclosure. Label semantic retrieval as "Memory search", explain it with "Find memories by meaning", and put the embedding model, provider and dimensions under "Advanced search settings".
Source details use the same bare icons and spacing, but their disclosures sit in the reading flow with fine separators. A border around each source-detail disclosure would make the page look like stacked settings cards.

Show information when it helps the owner decide or act. Keep technical explanations in deliberate disclosure, diagnostics, or documentation. Remove permanent implementation caveats and redundant shortcut instructions from routine UI. Keep accessible labels and keyboard support even when visible labels are unnecessary.

## Source of truth and evolution

- This document explains the design intent and rules for extending it.
- [Semantic tokens](../../apps/desktop/src/renderer/design-system/tokens.css) hold the current renderer values.
- [Shared components](../../apps/desktop/src/renderer/design-system/components.tsx) and their CSS implement the reusable treatments.
- [Presentation coordinator](../../apps/desktop/src/presentation.ts) owns native material, fallback, bounds, and the height spring.
- [Launcher research](../research/launcher-design.md) records external references. Owner feedback takes precedence over those references.

Change the existing token or component when a refinement applies everywhere. Add a new semantic role only when the meaning differs. A feature-specific composition can stay local until reuse becomes real. Keep documentation and code aligned in the same change.

## Review before delivery

Inspect empty and populated views, adjacent and long messages, multiline input, pending/error states, narrow widths, keyboard focus, and reduced motion. Check that typing and selection survive resize and incoming content. Verify actual native corners and glass over contrasting desktop backgrounds. Check multiple display scales and monitors for changes involving native geometry.

The owner has accepted the overall direction, not every future component or the entire Windows validation matrix. Pinned panels, the model picker, mixed-DPI behavior, and long-cycle motion checks remain open in [the Windows UI ticket](https://github.com/zF4ke/ada/issues/28).
## Task status and controls

While Ada interprets a message, show a separate compact "Thinking…" row immediately below it. Three staggered dots provide continuous visible activity. Keep the saved checkmark and time together in the receipt; they describe storage, not processing. The activity row enters and leaves gently, disappears when handling ends, and stays static under reduced motion. Dismissed history does not show live activity.

The document icon beside a source opens its details. Keep the original text separate from Ada's interpretation and disclose evidence on demand. This panel is for occasional inspection, not required graph maintenance. Preserve the top composer, use the existing panel tokens, and restore focus to the source control when Escape closes it. Capture and processing errors stay visible without turning every quiet note into a reply.

The Connections disclosure explores a selected record's stored references. Show a small neighborhood with directional links, readable node labels, and shared outline icons. Mint identifies the selected record and supporting references; challenges use a dashed warm line as well as their text label. Node size and position do not encode confidence or competence. Keep historical revisions and changed evidence explicit. More connections pages the neighborhood instead of loading the whole collection. Following a node preserves Back navigation and Escape. Below 420px of available content width, use readable linked rows. Record text and attribution remain under Selected record.

Disclosure springs measure their content with ResizeObserver so asynchronous results and wrapped text can change their height. Do not retain the loading state's height after data arrives. Reduced motion uses intrinsic height without spatial animation.

Replies appear below the source they answer, with a small Ada label and the same text measure as other messages. Quiet capture adds no empty reply or placeholder. Recoverable interpretation failures retry without a button. A task revision conflict refreshes the task context before the next attempt. Failures that need an account or route change remain visible. The saved checkmark always means receipt, independently of handling.

A started task appears under the source as a compact status row with its goal. The navigation rail places a small count at the lower right of the Tasks icon for open top-level tasks, including paused tasks. Completed top-level tasks use a Windows notification; its click opens Tasks. The count and notification come from committed task state, not model prose. Startup history does not trigger old completion notices.

The Excluded evidence disclosure describes one current activation. Show its count in the title and five reasons at first, then reveal twenty more per action. Keep the list collapsed by default and avoid rendering every reason in a long-running task at once.

Ada hides to the tray when focus moves to another app. The pin control keeps the launcher visible and on top while working with another window. Dropping local files adds their paths to the draft for review before sending. Hiding preserves the draft and current view. The model settings panel records a replacement global shortcut from the next supported key combination.
Windows-key combinations cannot be used for Ada's global shortcut. Explain the conflict beside the recorder when someone tries one, and keep recording so they can press another combination.

The app, executable, installer, and tray use the original lowercase Greek alpha in `apps/desktop/assets/ada.svg`. Keep the transparent background, rounded mathematical letterform, moderate stroke, and teal gradient. The owner requested this replacement in 0.6.0. Keep branding out of the composer. `scripts/build-icons.mjs` produces the PNG and multi-size Windows ICO assets from the vector.

The reply icon in task details targets the composer at that task. Show one compact target row below the input with a clear control. Persist the target with the draft, include it in height measurement, and remove it when that draft is submitted. It is a reference, not a chat mode.

Task rows use the existing divided list and glass panel tokens. Show the task's goal and current status together. Stop and Pause stay visible while work runs. Continue is available when work is paused, stopped, or waiting. Details disclose the wait reason, completion summary, and delivered files.

Expanded task details show a short recent progress trail from recorded task operations. Put the newest step first, keep the time quiet, and omit repeated model narration. Include meaningful change milestones without raw commands, prompts, or tool results. Refresh while the task runs and stop polling when the detail closes. Use the existing reading flow without cards around each step.

Owned subtasks appear inside their parent's details, with a small completion count and the same controls. Keep independent tasks at the top level. Cap visual indentation after two levels; deeper ownership still uses nested structure without consuming the text column.

Keep pending controls distinct from committed intent. Show "Stop pending" while a saved control has not reached the server; "Stopping" means stop intent is committed but cleanup remains. A note's dismiss control does not belong to this task-control system. Never label source capture as task completion.

## UI drift correction, 2026-09-25

### Navigation and costs

Conversation, Tasks, and Costs live in a detached vertical glass rail on the left, as the owner requested. The rail is a native child window, 56 logical pixels wide and 164 high, separated from the launcher by a 12px desktop gap. It uses the same material and system transparency fallback. Windows owns both outer edges and shadows. There is no invisible rectangle spanning the gap and no navigation tab strip inside the launcher.

The rail follows native movement and resizing, reserves space at the display edge, and hides or minimizes with the launcher. It has no separate taskbar entry. Reopening it does not steal focus from the composer. Arrow keys move between the named icon controls; Enter selects and Escape returns focus to the main window. A vertical spring highlight indicates the selected view and respects reduced motion. View selection survives renderer reloads through one main-process state. The composer remains mounted, preserving its draft and task target. The model selector still opens model and memory-search configuration.

Packaged checks cover actual movement, left-edge placement, hide/reopen, close-as-dismiss, renderer reload, keyboard selection, draft continuity, warm/cool native backdrops and the bounded resize behavior. Mixed-DPI, multi-monitor hardware and sleep/resume still require the wider Windows acceptance run.

Costs shows today's observed spend, total recorded spend, and a model breakdown, including memory indexing and search. Today starts at the desktop's local midnight. Attribute requests to their start date. Count each retained attempt once, including connection checks and failed or interrupted attempts; late accounting updates its existing entry. Never count missing accounting as a free call. Show pending and unknown counts alongside the totals. A dash means requests exist but none has a known cost; an empty ledger shows zero and a short empty state.

The view reads Ada's local ledger, not the provider's entire account balance or invoice. State its earliest recorded date. Refresh every five seconds while visible, and stop reading while the window is hidden. Keep stale amounts visible after a refresh failure with a concise error and Retry. This refresh performs no inference.

The owner rejected unanimated panels, cramped right edges, default browser controls and feature settings added without a coherent layout. New features must compose the shared controls above. A new setting is not finished because its data is wired up. Review its collapsed, expanded, hover, focus and narrow states in the packaged client, and keep default copy brief.

The automated layout check now samples picker entry/exit and selection movement, measures both resting and hovered note gutters, verifies dropdown keyboard selection and collision handling, and checks reduced motion and preserved drafts. Screenshot review remains necessary for composition and feel. The owner's acceptance of earlier glass styling does not approve these later changes automatically.

## Control and notice experiment, 2026-09-26

The owner found the screen, pin, and dismiss controls cramped. Keep each model-bar control at the shared 32px hit size with at least 6px between them. Pin and screen sharing use `aria-pressed`; their active state needs a persistent tinted fill, border, and icon response. The pin also gets a small status dot. Hover and press motion supplements the state rather than carrying it alone.

The send button uses a flat pale teal fill with only a subtle highlight on hover. Keep color concentrated in the primary action, selected controls, and status. The outer shell may have a faint colored reflection. Settings remain a solid reading surface. Select controls can show a small icon when it explains the field; menu options use icons for named objects such as memory kinds and reasoning, while numeric or user-defined options keep their text.

Errors use the shared `InlineNotice` with a muted tinted ground, a compact symbol, readable text, and an adjacent recovery action when available. Conversation interpretation failures use the same treatment. Loading retains a compact activity row whose dots move only while work is pending. All effects stop under reduced motion.

The shortcut recorder accepts Windows-key combinations where Electron can register them. Windows+Space belongs to Windows language switching, so show that conflict during recording and keep the previous shortcut. Registration failures leave the stored shortcut unchanged and give a specific error.

## Installer, 2026-09-26

The Windows Setup executable uses NSIS to extract the package, then opens a dedicated Electron setup window. That window owns welcome, progress, errors, and completion. The logo is the original SVG at device resolution; text is real UI text. The background has slow, low-contrast waves and stops moving under reduced motion. There is no promotional banner, bitmap text, directory picker, or stock NSIS install wizard.

Center the complete setup group below the title bar with at least 24px at its top and bottom. Keep the action in a separate row within that group, with a fixed 44px height and a visible keyboard focus outline. Hidden progress reserves no space. Roles, progress, errors and completion must fit at 700 by 650 and the 620 by 590 minimum, including 125% zoom. Reduce decorative logo size before shrinking controls. Bound long errors inside a scroll area that starts at the first line and retains at least two readable lines; do not clip the document or pin a detached action against the window edge.

Setup stages the new application under `%LOCALAPPDATA%\Ada`, then swaps the app directory. It keeps owner data outside the app directory, checks for a running installed Ada, and requests a graceful server shutdown. Progress follows actual copied bytes. Success offers to open Ada.

Register setup's handlers before loading its renderer. Keep role controls and installation disabled until existing component choices are read. A failed lookup offers to retry that lookup, without installing assumed choices. The completion action must name the application it opens.

Older servers without a shutdown endpoint get a short recovery instruction. If that server runs outside the app folder, Setup can finish installing and ask for a Windows restart before Ada opens. The Setup executable uses a separate multiresolution icon with a small download mark; the app keeps its original icon.

Removing the previous app folder happens after the new app and Windows shortcuts are ready. A locked old file may leave a backup folder behind, but Setup still shows success because the installed version works. A cleanup process from the installed package retries after Setup exits. Ada starts it again on the next app launch if the backup remains. It accepts only installer-owned `app.previous-<pid>` folders under the local Ada data directory, skips paths used by a running process, and never touches notes or task data.

## Panel sizing and dismissal

Screen sharing uses the same available-height layout as other panels. Opening it grows the window and hides the chat; dragging the window taller gives the picker more room. Scroll the panel only when its content exceeds the available area. Measure inner content, not a container stretched to the current window height.

After selection, the same window moves to a 320 by 400 pixel corner panel above other apps. The navigation rail disappears. Show recent owner messages and Ada replies and task text, a bottom input that keeps the same draft, the shared source, and a quiet Stop sharing control. Do not add a persistent capture status footer. Show a warning only when the source becomes unavailable. Keep the panel visible when focus moves elsewhere, and restore the prior window bounds when sharing stops. The top 16 pixels are the drag area; do not make the composer or model controls draggable.

Dismissing a conversation turn fades its message and responses together over 180 ms. Keep its height until the exit finishes, then let the native height spring shrink the window. Reduced motion removes the fade and height animation.

Startup uses one muted progress dot and one loading line. While the server connects, the model control stays quiet; after connection, that control can say "Loading models…" until model information arrives. Reserve reconnecting language for a connection that was previously established. Model loading retries automatically and does not display a fallback model as if it were selected.

## Task questions

Task details use a 12 px vertical gap between progress, the thread action, summary, delivered files, reply and evidence. Keep buttons sized to their contents. Native task-reader expansion animates all four edges around the original center, clamped to the display work area, and restores the original bounds on collapse. Reduced motion resizes immediately.

Keep questions inline in the conversation, with a small heading and a readable question. Use native radio buttons for one choice and checkboxes for several. Options have a quiet selected background, with no extra icon containers or nested cards. Nothing is selected initially. Labels and optional descriptions are clickable together.

Always allow a written answer. Require an answer before enabling Send answer. Show saving and queued states beside the button; keep the entered text after a save failure. Use the conversation's height limit and scrolling for long option lists.


While sharing, retain both sides of each recent conversation turn. Show locally queued messages immediately and reconcile them by command ID when the server accepts them. Use quiet author labels and a lighter text color for Ada. The bottom composer keeps its draft through sharing transitions. Never make sending a message remove its only visible representation.

While sharing, sample locally at one frame per second and retain a bounded history of visually distinct, unsent frames. Keep at most 24 frames from the last 60 seconds within a 4 MB encoded-image budget. For each message, select up to three historical frames across time intervals, preferring visual differences from each other and the latest view. Always append a newly captured latest frame, even when the screen is unchanged. Clear sent history only after successful delivery; Stop and source changes discard the local buffer. A capable selected model receives the actual image with its capture time. There are no idle uploads or inference calls. Earlier frames use a 1280-pixel maximum edge; the latest retains up to 2560 pixels for text legibility. The model receives frame timestamps and an explicit latest marker. The sample can omit brief events and is not a complete recording. Retries retain the prepared observation, and capture failures remain distinct from successful visual input.

The isolated live check is `node dist/tests/evaluate-shared-chat.cjs --live` after building. It supplies a random label only through a synthetic shared image and checks the resulting chat reply. The desktop sharing test separately checks visible sent messages, static and changing captures, focus, and Stop.

The `--history` option on the live shared-chat check supplies two different labels only in image pixels and verifies that the model reports them in chronological order. The desktop check also verifies that unchanged screens still produce a latest observation after earlier history has been acknowledged. Latest snapshots come from the explicitly selected native capture source, independently of video presentation callbacks.
