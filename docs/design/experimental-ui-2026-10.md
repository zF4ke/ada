# Experimental Ada interface

The owner requested a complete interaction and visual redesign on 25 October 2026. This experiment keeps Ada's compact Windows companion model while changing how its navigation, controls, content and feedback relate. Research and source observations are in [the research notes](../research/ada-ui-redesign-2026-10-25.md). The owner subsequently requested personal-ui updates from their explicit feedback. Reusable preferences go there; product-specific layout and colors stay here.

## Direction

Use a stronger native type hierarchy, quieter structure and continuous, purposeful movement. Segoe UI remains the family. Reading text starts at 14px with a medium weight; controls use 14px semibold, supporting text 13px and incidental metadata 12px. Group titles use 16px semibold. Icons have consistent boxes and a stronger stroke. Do not simulate weight with shadows or move glyphs on hover.

The owner rejected the first palette's green cast. The revised default restores the neutral T3-style canvas `#0a0a0a`, fields and sections `#111111`, primary text `#f5f5f5`, muted text `#a3a3a3` and aqua actions `#b6e0da`. Themes replace interaction roles throughout the app. Warning, error and real provider artwork keep their own meaning.

The first sketch put every settings group in a card. Review against the brief rejected that: it repeated boundaries without making relationships clearer. Use headings, aligned rows and spacing for settings. Give an independently selectable theme a preview card because its appearance is the object being chosen. Treat a plugin's configuration as part of that plugin, not an app-wide connection category.

## Relationships

```text
Settings
  category navigation      selected category and its grouped controls

Plugins
  collection / search / Runs in filter / Install
  stable count or operation feedback
  plugin row: artwork, name, author, state, location, one useful next action
    plugin page: Settings / Overview / Access when those destinations exist

Themes
  preview + name + author + Use theme or Current
```

At narrow widths, settings navigation remains visible in a compact grid. Wider windows can place it beside the selected group. Preserve drafts and scroll position across navigation. A filter changes a collection, while a tab changes a peer destination. Plugin location is never inferred from the currently selected filter when an action runs; each row retains its exact host and authority binding.

Theme selection reads validated color data without enabling a package's executable features or changing its grants. Choose a palette directly from its preview. Mixed packages expose their executable features separately through access or build review. Show Current only after the actual selection is acknowledged. Failed selection retains the previous appearance. Disabling executable features keeps the palette; uninstalling its package falls back to Ada's appearance while retaining the unavailable preference for recovery.

## Motion

Use a shared spring for selection backgrounds, switch thumbs, focused surfaces and real changes in size. Preserve velocity when an interrupted interaction reverses. Keep labels, icon boxes and click targets stable during ordinary feedback. Larger surfaces can connect to their trigger, but their contents must not wobble or repeatedly re-enter after polling.

Navigation uses a short in-place transition and a persistent selection indicator. A pending action keeps its control width and icon slot. Operation status replaces a reserved summary area instead of inserting rows above the collection. Dismissal moves remaining content once, with batched reads and writes. Avoid competing renderer and native-window height animations. Reduced motion retains clear state without spatial movement.

## Coverage and acceptance

- Conversation, task list/thread, memory/evidence, apps, costs, devices, recovery and model controls share the new hierarchy and control feedback.
- Settings, server manager, setup and secondary windows use the same typography, icons and semantic roles.
- Plugin configuration appears only within the owning plugin. Model-provider credentials remain app configuration.
- Plugin authorship is declared attribution, not a verified publisher claim. Older packages without an author remain valid.
- Theme previews, direct selection and active feedback work with real host bindings. Orchid changes navigation, focus, selection and interactive accents without recoloring brand artwork or status meaning.
- First-use and empty states explain the next useful action in place. No blocking tour is required to understand a control.
- Check narrow and normal sizes, realistic long content, loading/error states, rapid reversals, keyboard access and reduced motion. Capture resting and transition states and measure layout displacement and frame intervals.

This document records intent. A passing build or these proposed values alone do not establish that the experiment is finished or fluid.

## Owner feedback for the second preview

Keep the stronger font, Settings navigation, task tabs, Costs and Recovery. Restore the pin animation and neutral palette. Use compact one-line task rows, quiet Discuss actions, corner-aligned dismissal, a left-aligned active count and View dismissed with a history icon. Avoid thick outer focus rings and icon tiles in inline errors.

Grow the source reader for actual content and failure recovery. Inset app hover content, move Open in window beside Refresh, remove artificial bottom gaps and hide completed import bars. Review separates Findings, Activity and Memory use. Memory settings share consistent section spacing; Environment setup belongs beside the AI providers heading.

Plugins need compact meaningful color swatches, quiet detail links, aligned option labels, a restrained empty state, modal motion and no replay of offscreen navigation when filtering. Keep pending operation geometry stable. The public package catalog is https://github.com/zF4ke/ada-plugins; its README is an installation starting point with development mechanics linked separately.

The model picker suppresses empty score columns and repeated missing-price labels without inventing data. Add any OpenRouter model by catalog search or exact ID, retaining and validating its route across restart. Reasoning uses a compact discrete tier selector near the model list. The owner rejected the first full-width range track.

Ada loads plugin development guidance only on request, choosing supported contributions before optional source patches, while keeping direct fixes for shared core correctness. Update the manual, guide and personal-ui preferences to describe the final behavior. Cleanup removes unused controls/styles and stale current guidance, while retaining research history, owner data and recovery inputs.
