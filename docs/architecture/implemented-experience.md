# Task experience and delayed feedback

Task completion or failure now commits an observation source and an unassessed experience on the same SQLite transaction as the terminal task state. A failed write rolls back both. Repeating capture returns the retained experience.

The observation records the goal, task revision, recorded status, and counts of operation outcomes. The experience references up to 64 recent observed attempts. `inspect_task_experience` pages through the full operation journal and shows the exact knowledge selected for each activation. Selection records exposure, not proof of use or benefit. An operation succeeding does not establish that its output satisfied the owner.

Later conversation or task work can revise an experience against its prior revision. Supported or challenged attribution must reference the addressed choices and exact feedback or outcome evidence. Other exposed knowledge receives no automatic credit. Ambiguous attribution remains unresolved. Original outcomes and earlier interpretations remain inspectable.

`inspect_knowledge_evidence` follows support, challenge, and feedback references to original sources. Several interpretations of one source retain one source identity. Different identities are not proof of independent corroboration. The inspector does not increase any weight or revise knowledge.

Imported and observed sources remain usable while intake processing is pending. `needsReview` refers to changed evidence, not unfinished digestion. Reviewing a change's relevance to a task does not clear a stale interpretation's evidence obligation.

Validation covers atomic completion, partial delayed feedback, unchanged unrelated choices, shared provenance, withholding deleted evidence, and using imported sources while rejecting stale interpretations. These checks establish storage and execution behavior. They do not establish the quality of a model's causal judgments or transfer to a new context.

Consolidation, contextual transfer evaluation, owner graph inspection and linked deletion are now implemented. See [the original plan status](original-plan-status.md) for their contracts and evidence. No popularity score or automatic competence reward is introduced here.
