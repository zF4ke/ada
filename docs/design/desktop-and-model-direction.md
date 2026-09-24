# Desktop and model direction

Status: initial interaction direction agreed with the owner. Implementation mechanisms and explicitly marked proposals remain open; this is not an implementation specification. The linked issue holds the canonical decision resolution.

## Owner direction

- The owner accepted the revised dark-glass launcher direction and asked for both reusable code and written guidance. [The design system](design-system.md) is the guide for continuing the UI design; this document preserves the original direction and context.

- Prefer TypeScript. The owner also knows JavaScript, Java, C, and Python.
- Build a minimal Electron client with a separate server. Desktop is preferred over a web page for the first interface.
- Target Windows only initially. The owner has no Mac. A possible Linux port is a much later consideration and should not drive current design work.
- Smooth spring animations, including the expanding window experience, remain an explicit Windows requirement. Electron's built-in limitations do not justify dropping or degrading that goal. Investigate and verify an appropriate implementation on Windows; the mechanism remains open.
- Aim for a clean, smooth, restrained, Apple-like experience. The initial window should feel closer to Raycast: compact and centered, with floating panels appearing when useful and smooth spring expansion when more space is needed.
- The owner explicitly confirmed dark mode during initial implementation, then refined the material direction: "modern transparent" and "kinda frutiger aero maybe". Keep the compact centered Raycast-like layout. Explore dark translucent glass, background blur, subtle reflected highlights, and restrained color. The Frutiger Aero reference is tentative inspiration; the exact material treatment still needs the owner's hands-on feedback.
- Validate desktop translucency on Windows, including readability over varied backgrounds, reduced-transparency preferences, and a readable opaque fallback when the effect is unavailable. The revised client implements native acrylic on supported Windows versions, with an opaque fallback. Material styling remains subject to owner feedback.
- Use proper reusable hooks and components. The owner likes shadcn/ui; adopting particular components or its lint tool still needs judgment.
- Let the owner choose which models are available and influence their assignments. Support experimentation and cost awareness without a large matrix of models for narrowly separated functions. This policy can evolve.
- Preserve the earlier distinction between cost visibility and a spending cap. There is no preset cap on owner-triggered work.
- Continue written planning. No additional demonstration pages unless requested.

## Local design references

- Owner feedback on the first build requires a top input, a centered close icon, no top-left branding icon, compact content-driven height, clear message separation, and direct input copy. Remove the empty-state slogan, newline hint, and permanent implementation-status footer. The revised client implements these corrections; [launcher research](../research/launcher-design.md) records the supporting references.

The repertoire is at `C:/Users/yFake/OneDrive/Ambiente de Trabalho/www/repertoire`. Its README and `design/DESIGN_PRINCIPLES.md` provide existing preferences derived from other projects. The folder also contains PDF and Figma references; these have not received a full visual review for Ada.

Relevant principles include restrained color, hierarchy through typography and spacing, purposeful motion, stable inputs and layouts, reduced-motion support, and consistent reusable components. Context matters: preferences from a particular previous product should not automatically dictate Ada's design. The owner's current direction takes precedence.

## Agreed model-selection direction

Start with a small owner-enabled model list, one default, and an explicit per-task override. The owner agreed to using that default with a small editable policy for helpers and capability requirements such as vision. Do not silently expand the enabled roster. Avoid requiring a model choice for every internal operation.

Ada should explain which model ran and expose available usage/cost information. Capability requirements, such as image input, must influence eligibility. A model being inexpensive does not establish that it can perform a task adequately.

On 2026-09-24 the owner clarified that a free model through OpenRouter should be the initial default. Paid frontier-model tokens are not a sustainable assumption. Sophia's OpenCode Zen access and Codex subscription access deserve early integration work. Preserve a small enabled set and no silent paid fallback. The [runtime policy](../architecture/runtime-and-desktop.md) and [provider investigation](https://github.com/zF4ke/ada/issues/16) specify access, fallback, and live-verification requirements; [the original note](../notes/affordable-model-access.txt) retains the owner's wording.

The same clarification retains Sophia's cheap paid OpenRouter choices, GLM Flash and DeepSeek V4, and adds MiMo-V2.6-Pro. These are selectable paid options alongside the free default. MiMo Pro must not be replaced with a free Flash variant merely because the default is free.

The owner subsequently specified `deepseek/deepseek-v4-flash-0731`, added `inclusionai/ling-3.0-flash-vl`, and confirmed `xiaomi/mimo-v2.6-pro`. Retain GLM 5.3 Flash as well. The model picker must show intelligence scores and pricing in a polished compact UI. The runtime policy defines source attribution, comparable score versions, missing-data states, route-aware prices, and keyboard behavior; final visual feel still needs owner use.

## Client and server proposal

Keep task execution, durable conversation state, knowledge, and model access in the server. The client presents that state and sends owner input. The owner agreed that dismissing the interface leaves work running, reopening restores the conversation and draft, routine progress stays quiet, and blockers or completed results may attract attention. Stopping work is explicit.

The owner also expects recovery after a crash, unless Ada or the relevant work was explicitly stopped or told to stop. Preserve explicit stop intent across restart. Restoration of visible state and resumption of interrupted execution are separate concerns. Proposed engineering requirement: inspect uncertain action outcomes before retrying, so a crash after an external action does not cause blind repetition. Persistent failure should remain visible rather than causing an endless restart/retry loop. The recovery mechanism and Windows startup behavior remain unspecified; keep recovery proportionate to the earlier preference for simple checkpoints.

The compact window is an entry point. Long conversations, code, documents, and graph inspection must have enough space for sustained work. The owner wants room to be surprised and needs to feel the interface before settling the panel arrangement. Independent windows versus internal panels remains a design exploration for implementation, not another questionnaire or an authorization for a demo page now. Reliability is a requirement: assess focus, keyboard interaction, panel placement, resizing, dismissal, and restoration on Windows when implementing it.

## Tooling assessment

The [shadcn lint repository](https://github.com/shadcn-ui/lint) describes a configurable design-system linter for Tailwind v4, available through ESLint and Oxlint. It can enforce theme values and component styling contracts; shadcn/ui is not required. It is development tooling, so it need not become part of Ada's shipped runtime. No local installation or performance measurement has been performed.

Recommendation: consider it after Ada has real design tokens and component conventions to enforce. Start with useful, narrow rules rather than treating every default as a permanent design constraint. Lint compliance does not establish visual quality. The [inline-style rule](https://github.com/shadcn-ui/lint/blob/main/docs/rules/no-inline-styles.md) supports exceptions, which may matter for animation and dynamic geometry.

Electron's [window API](https://www.electronjs.org/docs/latest/api/base-window) documents the built-in animated bounds/size option as macOS-only. Smooth spring motion inside the renderer and smooth native window resizing are separate engineering concerns. The Windows experience must be checked during implementation; this finding does not establish that the requested interaction is impossible.

The owner explicitly reaffirmed Windows spring motion after this limitation was explained. Evaluate candidate approaches against visible smoothness, input responsiveness, focus stability, and correct behavior across display scaling and multiple monitors. Choose the window implementation to satisfy that experience rather than treating a missing convenience API as a product constraint. Do not claim an approach works before testing it on Windows.

## Agreed shared-chat behavior

The owner agreed to the following behavior on 2026-09-24:

- A clear request starts work.
- A standalone note is captured quietly with a subtle visible acknowledgment.
- A correction updates the relevant knowledge and reaches affected ongoing tasks.
- A thought or tentative idea stays tentative. Discussion does not turn it into an instruction or established fact.
- One message can combine these purposes; do not force a single exclusive classification.
- Ask when a mistaken interpretation would materially change what Ada does. Otherwise proceed with a reasonable, correctable interpretation.
- Ordinary conversation is the default, with quiet capture when a message clearly needs no reply. Natural wording such as "just saving this" works without a separate notes mode.

Hypothetical example: "I'm starting to dislike blue interfaces" records an emerging preference. It does not authorize redesigning active projects or establish a permanent ban on blue. These are behavioral expectations, not a requirement for hardcoded phrase matching.

## Details carried forward

- What fallback should apply when the selected model is unavailable or lacks a required capability and no configured alternative can handle the task?
- Determine the panel arrangement through the owner's experience during implementation; do not force that choice in advance.
- Specify crash recovery, explicit stop persistence, client quit, and Windows startup behavior without a large recovery framework.
- Implement and verify shared-chat interpretation and subtle capture feedback against the agreed behavior above.

The interaction discussion is tracked in [Choose the first interaction and continuity expectations](https://github.com/zF4ke/ada/issues/8).
