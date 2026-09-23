# Memory walkthrough: delayed feedback and contextual learning

Status: hypothetical design exercise. All messages, preferences, artifacts, and outcomes below are invented. They are not personal knowledge about Ada's owner. No code or model experiment has been run. This develops the open [memory decision](https://github.com/zF4ke/ada/issues/6) and the [design exploration](memory-exploration.md).

## Purpose

Exercise several requirements together: retaining originals, contextual interpretation, temporary assembly, delayed feedback, revisable relationships, shared knowledge across abilities, and propagation to ongoing work. A small example is useful only if it exposes the difficult distinctions.

## Before the task

The hypothetical owner previously said, "I like minimal charts." Ada retained the message and formed a revisable interpretation about visual preferences.

The statement does not establish that small text is always preferable, that all interfaces should be minimal, or that every chart should use the same layout. If Ada infers any of those things, the inference should be inspectable separately from the statement that supports it.

Ada also has general design material, chart-rendering tools, and examples. No fixed chart skill package has been selected.

## The first task

The owner asks for a comparison chart for a presentation. Ada selects the minimal-chart preference, relevant design material, an example, and a tool. It produces a chart with direct labels that look tidy on its local preview but are small.

The retained experience links the request, important material as it existed then, the choices made, and the result. The selection documents what was used, not which items caused success. No owner feedback has arrived. Completion, silence, and repeated reuse do not establish approval.

In the proposed graph view, the selected material can be highlighted as this task's activation. Ending the task removes the need for that active context; it does not delete its underlying material, learned relationships, or relevant experience.

## Delayed feedback

Three days later, the owner says, "The chart looked good on my laptop, but the labels were unreadable when projected. Keep the direct labels; make them larger for presentations."

If the chart is identifiable from the conversation, Ada attaches the feedback to that experience. If several charts fit, attribution remains uncertain until resolved. It should not invent which result the owner means.

The feedback supports the direct-label choice and challenges the label size under projection. It does not reject minimal charts or establish a preference for large labels in every medium. The palette remains unassessed. This is partial, scoped feedback rather than a positive or negative verdict on every contributing connection.

Ada can retain the original preference, the new instruction, the scoped interpretation, and their relationship. The historical experience still records the inputs available when the chart was made. A correction should not rewrite history to imply Ada knew the later feedback already.

## What changes, and what does not

| Material | Proposed consequence |
| --- | --- |
| Original minimal-chart statement | Retain; the new feedback does not retract it |
| Inference that minimal means small labels | Challenge or qualify it using the feedback |
| Direct-label example | Add contextual support, without declaring universal success |
| Guidance for projected charts | Connect the explicit presentation instruction and its supporting experience |
| Palette choice | Leave its outcome unknown |
| A generated summary saying the owner prefers small labels | Mark for correction; merely storing the new message would leave this derivative stale |
| Another presentation task already using the small-label inference | Notify it of the relevant update so it can reconsider its current work |
| An unrelated text-editing task | Do not inject chart feedback into its context |

These consequences describe desired behavior. A dependency-tracking or notification mechanism is not selected by this table.

## Later reuse and overlapping abilities

A new presentation chart should find both the original preference and the scoped instruction, with the later instruction constraining the current presentation choice. The old example can remain useful without dictating its original label size.

A desktop dashboard task may also benefit from direct labels and readability material. The exact instruction about projection is not automatically a universal dashboard rule. Ada may consider whether the experience suggests a useful check, while distinguishing that transfer hypothesis from the explicit instruction.

Thus charting and interface-design clouds can share knowledge without sharing every condition. One observation can inform multiple tasks, but its applicability must be reassessed. Separate copied skill files would make this harder to maintain; a single undifferentiated strength would lose the scope.

## Possible consolidation

A requested review could revisit earlier outputs influenced by the small-label interpretation. It may identify candidates for checking or discover that a summary overgeneralized the owner's original statement.

That review does not create new evidence that every earlier chart failed. It also need not change anything if the earlier outputs had adequate labels for their actual use. Repeated reviews of this same feedback cannot count as multiple independent endorsements or failures.

No autonomous schedule, artificial dreaming process, or scoring formula is required to articulate this behavior. Whether a model-assisted review improves it remains an experimental question.

## Implications for the conceptual model

These are assistant proposals for discussion, not approved storage structures.

- Preserve sources separately from the interpretations that refer to them. They belong to one connected body of knowledge, while retaining different meanings.
- A relationship needs a meaning and applicable circumstances, with supporting or challenging evidence. A bare edge weight would not express the feedback above.
- Preserve an experience as a combination of selected material, choices, and outcome evidence. Pairwise edges alone do not establish causal contribution.
- Revisions must account for downstream summaries and active work. Information being present in storage does not imply behavior has updated.
- A graph view should expose the difference between durable knowledge, inferred relationships, evidence of use, and activation for one task.
- The difficult learning question is transfer: what warrants carrying a lesson from one situation into a different one? Fixed exact-match scopes would miss useful generalization, while unrestricted similarity could spread a bad rule.

These distinctions do not each demand a module, service, or specialized database. The architecture should carry them explicitly with as few understandable mechanisms as practical.

## What this exercise has and has not established

It exposes cases a candidate design must be able to represent and explain. It does not prove Ada can correctly interpret feedback, retrieve rare instructions, detect all affected tasks, or select appropriate transfer scopes.

A later experiment should include an ambiguous-feedback variant, a changed-preference variant, and a distractor that is frequently retrieved but contradicted by the explicit instruction. Compare behavior with and without experience-informed associations using the same sources. Test outcomes and inspect the recorded state; a plausible final answer alone could hide lost history or unsupported reinforcement.
