# Self-improvement and the personal toolkit

Status: behavioral direction agreed in discussion. Technical mechanisms remain to be designed. The [self-improvement decision](https://github.com/zF4ke/ada/issues/7) holds the canonical resolution.

## Agreed direction

Ada may change every part of itself under the owner's freedom-first direction. Improvement should have a concrete purpose and evidence appropriate to that purpose. Focused checks, actual task outcomes, owner experience, and perspectives from other models may contribute evidence; none is universal proof. A visual change still needs the owner's experience of it.

The owner accepted provisional adoption when everyday use is needed to establish a change's benefit. Keep a simple restore point and an honest record of what is still uncertain. Ada may revise evaluation methods too, while preserving previous criteria and results so changing the evaluation does not silently relabel a regression as success.

Checkpoints remain a fallback. Versioned code/configuration and relevant data copies are a starting proposal; exact mechanics are open. No comprehensive rollback framework, mandatory approval categories, or expectation of undoing external actions is introduced. Distinguish restoring an implementation from discarding newer user data when designing restoration.

## Extending capabilities

Self-improvement also includes developing a missing capability to complete a requested task. The owner may ask Ada to implement a system that makes the task possible. Building that capability should lead back to the original outcome rather than leave the original request forgotten. This is owner-triggered work, even if Ada executes it while the owner does other things. Autonomous initiation remains optional and late-stage.

The owner also wants the possibility of a personal toolkit: custom programs, or adapted open-source programs, that expand the owner's capabilities and allow Ada to participate directly. This is broader than internal harness changes. The earlier choice to build Ada's own harness does not prohibit using or forking software for an application in this toolkit.

Examples supplied by the owner are possibilities, not committed deliverables:

- A finance tracking application.
- A book reader with notes and reading progress, allowing discussion of the book with Ada.
- A research and note-taking application for thesis work, potentially including an Overleaf-like writing experience with the model.

Build these as actual needs arise. No particular existing project, Overleaf integration, model provider, app framework, or first toolkit program has been selected. No implementation is authorized by these examples alone.

## Architectural implications to investigate

These are recommendations, not additional owner decisions:

- Give Ada deliberate ways to read relevant application state and perform actions, rather than depending solely on pixels and simulated clicks for software we control. Keep the human interface useful in its own right.
- Share Ada's model access, knowledge, and task continuity where useful instead of making each app a separate assistant with drifting preferences.
- Identify where each application's authoritative data lives and reference it from Ada's knowledge as appropriate. One connected body of knowledge need not duplicate every transaction, document, or reading-progress update.
- Embedded interaction can supply relevant context, such as the current book and passage or selected thesis section. Determine scope from the activity instead of indiscriminately loading the entire application into model context.
- Build or adapt according to the need. Avoid a universal app platform before concrete applications expose reusable requirements.

Still to specify: change evaluation records, provisional adoption and reconsideration, simple restoration mechanics, application integration boundaries, state synchronization, and capability development followed by resumption of the original task.
