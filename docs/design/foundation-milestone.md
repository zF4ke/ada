# Foundation planning: superseded milestone proposal

Status: the owner rejected the reduced-foundation framing below. Retained as discussion history, not the current plan. The [architecture and development planning decision](https://github.com/zF4ke/ada/issues/9) tracks the corrected direction.

## Owner correction and current direction

The owner prefers taking longer to build Ada well over delivering weaker versions of memory, understanding, interface, or their integration merely to reach a milestone. The proposed workflow already depends on these parts working well together. Deferring good connections and contextual learning as later polish would undermine the foundation it claims to validate.

Design the intended architecture and its difficult interactions before choosing an implementation sequence. Intermediate development and focused experiments may verify mechanisms; they do not lower the product requirements or establish that a reduced assistant is an acceptable deliverable. Previously explicit deferrals such as autonomous initiation, cloud operation, Linux, and concrete personal applications still stand.

The owner must understand the proposal. Use explanatory component, domain/class, sequence, state, and user-flow diagrams where each answers a real question. LaTeX/PDF is welcome for a readable architecture document. Diagrams must expose responsibilities, data ownership, interactions, and unresolved choices rather than decorate an incomplete design.

The next architecture proposal should explain:

- The intended system as a whole, its responsibilities, and why its boundaries exist.
- Memory representation, meaningful relationships, source/interpretation distinctions, retrieval, context assembly, corrections, experience, and learning. Identify mechanisms and evidence gaps rather than hiding them behind a box labelled memory.
- Conversation interpretation, task coordination, model/tool execution, interruption, persistence, and recovery through concrete end-to-end scenarios.
- Windows client behavior, spring motion, and state continuity, including how the implementation can be verified on Windows.
- Model access and selection, capability development, and the integration boundary for the personal toolkit.
- Self-change evaluation and simple checkpoints, retaining the owner's freedom-first direction.
- Tradeoffs, alternatives, uncertainty, and focused investigations needed before committing to unresolved mechanisms.
- An implementation order derived from these dependencies, preserving the agreed quality bar.

No document can prove an untested memory mechanism reliable. Uncertainty must remain visible and be investigated; it must not silently become an excuse to substitute a weaker requirement.

## Historical proposal, superseded

## Intended experience

Use Ada through its Windows client to do useful work, continue the conversation while work runs, retain and correct knowledge, and reopen without losing continuity. This should exercise Ada's own harness across interface, execution, model access, and memory together.

Recommended first real workflow: ask Ada to investigate a question about this project using supplied material and primary documentation, produce a sourced local Markdown artifact, and revise it after a correction. The exact task should be useful at implementation time, not a canned answer prepared to pass a demonstration.

## Proposed evidence for advancing

- The owner finds the compact Windows interface usable and its motion smooth. Opening, typing, expanding, dismissing, and returning preserve focus and draft state. Product use supplies visual feedback; another planning demo page is not required.
- A task uses real tools and produces a useful inspectable artifact. Tool or model failure remains visible rather than being reported as successful completion.
- While it works, the owner can discuss another matter, leave a quiet note, request status, correct the task, and stop it without confusing which work the message affects.
- Relevant retained information is found in later work. A scoped correction changes applicable behavior without erasing source history or spreading into unrelated contexts. An unrelated note does not pollute every task's context.
- Dismissing/reopening preserves continuity. A controlled interruption exercises recovery and durable stop intent. An uncertain external action is not blindly repeated.
- The owner can change the selected model within the configured enabled set. Available usage and cost are inspectable; no preset spending cap is introduced. No full routing matrix is required.
- The owner can explain the main components and follow one request through them with a concise diagram and code references. Debugging detail is available without being part of normal conversation.

Use focused automated checks for deterministic behavior and representative real model/tool runs for interpretation, retrieval, and task execution. Owner use supplies evidence on usefulness and feel. Keep observed failures and uncertain outcomes visible. Exact cases and any quantitative thresholds belong in the implementation specification, not arbitrary numbers chosen before a design exists.

## Later stages and design obligations

This milestone does not complete Ada's memory research, graph visualization, self-development, or personal toolkit. Later stages should strengthen retrieval and contextual learning, then demonstrate building a missing capability and returning to the task that needed it. Develop personal applications when actual needs arise. Autonomous initiation, cloud operation, and additional operating systems retain their earlier later-stage status.

Before implementation, still design execution persistence and coordination, memory representation and context assembly, provider access and fallbacks, Windows interaction/motion, and the boundary for toolkit applications. Preserve these obligations when splitting implementation tickets; the milestone is a way to exercise the architecture, not an excuse to skip it.
