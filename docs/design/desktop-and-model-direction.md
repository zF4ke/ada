# Desktop and model direction

Status: owner preferences and discussion proposals, not an implementation specification.

## Owner direction

- Prefer TypeScript. The owner also knows JavaScript, Java, C, and Python.
- Build a minimal Electron client with a separate server. Desktop is preferred over a web page for the first interface.
- Aim for a clean, smooth, restrained, Apple-like experience. The initial window should feel closer to Raycast: compact and centered, with floating panels appearing when useful and smooth spring expansion when more space is needed.
- Use proper reusable hooks and components. The owner likes shadcn/ui; adopting particular components or its lint tool still needs judgment.
- Let the owner choose which models are available and influence their assignments. Support experimentation and cost awareness without a large matrix of models for narrowly separated functions. This policy can evolve.
- Preserve the earlier distinction between cost visibility and a spending cap. There is no preset cap on owner-triggered work.
- Continue written planning. No additional demonstration pages unless requested.

## Local design references

The repertoire is at `C:/Users/yFake/OneDrive/Ambiente de Trabalho/www/repertoire`. Its README and `design/DESIGN_PRINCIPLES.md` provide existing preferences derived from other projects. The folder also contains PDF and Figma references; these have not received a full visual review for Ada.

Relevant principles include restrained color, hierarchy through typography and spacing, purposeful motion, stable inputs and layouts, reduced-motion support, and consistent reusable components. Context matters: preferences from a particular previous product should not automatically dictate Ada's design. The owner's current direction takes precedence.

## Model-selection proposal

Start with a small owner-enabled model list, one default, and an explicit per-task override. Consider one optional helper assignment for less demanding work if it proves useful. Avoid requiring a model choice for every internal operation.

Ada should explain which model ran and expose available usage/cost information. Capability requirements, such as image input, must influence eligibility. A model being inexpensive does not establish that it can perform a task adequately. Whether Ada may choose alternatives automatically, and under what fallback policy, remains to be agreed. No specific model, provider, or subscription integration is selected here.

## Client and server proposal

Keep task execution, durable conversation state, knowledge, and model access in the server. The client presents that state and sends owner input. Hiding the client should not cancel work or erase a draft. Distinguish hiding the interface, quitting the client, and stopping Ada explicitly. These lifecycle details remain proposals.

The compact window is an entry point. Long conversations, code, documents, and graph inspection must have enough space for sustained work. The owner has not yet chosen whether floating panels are independent desktop windows, panels within the main window, or both.

## Tooling assessment

The [shadcn lint repository](https://github.com/shadcn-ui/lint) describes a configurable design-system linter for Tailwind v4, available through ESLint and Oxlint. It can enforce theme values and component styling contracts; shadcn/ui is not required. It is development tooling, so it need not become part of Ada's shipped runtime. No local installation or performance measurement has been performed.

Recommendation: consider it after Ada has real design tokens and component conventions to enforce. Start with useful, narrow rules rather than treating every default as a permanent design constraint. Lint compliance does not establish visual quality. The [inline-style rule](https://github.com/shadcn-ui/lint/blob/main/docs/rules/no-inline-styles.md) supports exceptions, which may matter for animation and dynamic geometry.

Electron's [window API](https://www.electronjs.org/docs/latest/api/base-window) documents the built-in animated bounds/size option as macOS-only. Smooth spring motion inside the renderer and smooth native window resizing are separate engineering concerns. The Windows experience must be checked during implementation; this finding does not establish that the requested interaction is impossible.

## Questions still open

- Should Ada normally use the selected default until the owner overrides it, or choose among enabled models under a small editable policy?
- Should floating panels detach into movable desktop windows, remain inside the main window, or support both?
- How should hiding, reopening, quitting, and continuing local work behave?
- How should quiet note capture and task notifications fit this interface without requiring separate note entry?

The interaction discussion is tracked in [Choose the first interaction and continuity expectations](https://github.com/zF4ke/ada/issues/8).
