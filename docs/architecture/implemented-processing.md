# Recorded memory processing

This report describes the original task-driven processing mechanism. Version 0.6.0 also schedules bounded internal reviews after meaningful new evidence, with recorded attempts and controls in Memory. See the [memory guide](../guide/memory.md) and [verification guide](../guide/validation.md) for current behavior and comparison results.

`inspect_knowledge_processing` pages pending intake and changed-evidence obligations by a stable cursor. It returns current accessible revisions. Historical obligations stay in the database for audit, but do not appear as current work. Deleted supporting material is withheld.

During a requested task, `revise_knowledge` can submit processing decisions with exact source revision and cause identities. Each decision records a rationale. Intake can finish without creating another statement when the original is sufficient. Changed-evidence review must revise the affected interpretation in the same transaction, using evidence that no longer needs review. Acknowledgment cannot certify stale evidence.

The operation's dispatch check, knowledge revisions, processing decisions, and observed result commit together. Stop and newer context still prevent dispatch. A source correction after inspection rejects the stale decision. Repeating a committed operation returns its recorded result. Reviewing unchanged material does not publish a new memory change, increase support, or start another processing cycle.

This makes requested digestion and reconsideration available through Ada's normal task loop. It does not schedule continuous background inference. Pending imports and stale interpretations are durable triggers that requested work can inspect. Automatic bounded scheduling and semantic consolidation comparisons remain unfinished.

`consolidate_knowledge` combines redundant statement interpretations only when scope, authority, uncertainty and validity agree. All original evidence and outgoing qualifications remain linked. The originals receive superseded revisions with an ended validity interval, so they remain inspectable without appearing as active guidance. Retrieval follows these records to incoming qualifications and challenges. Consolidation does not count copied interpretations as independent support.

Undo restores each original as a new revision with its previous validity and retires the combined interpretation. Every affected current revision must still match. Later changes reject a wholesale undo and require individual reconsideration. Sources, unrelated later learning and task history stay intact. Consolidation uses the ordinary task admission and Stop checks; revision changes and the operation outcome commit together.

Memory's Imports disclosure shows retained source counts and committed byte progress, including interrupted imports. That progress does not imply interpretation or embedding coverage. Deletion removes the affected import listing as well as its retained source path.

Tests cover no-change digestion, duplicate receipts, stale-source rejection, changed-evidence repair, rollback on decision failure, paginated coverage, inaccessible evidence, and a coordinator task using the actual tools. Model judgment remains subject to behavioral evaluation.
