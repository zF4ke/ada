# Recorded memory processing

`inspect_knowledge_processing` pages pending intake and changed-evidence obligations by a stable cursor. It returns current accessible revisions. Historical obligations stay in the database for audit, but do not appear as current work. Deleted supporting material is withheld.

During a requested task, `revise_knowledge` can submit processing decisions with exact source revision and cause identities. Each decision records a rationale. Intake can finish without creating another statement when the original is sufficient. Changed-evidence review must revise the affected interpretation in the same transaction, using evidence that no longer needs review. Acknowledgment cannot certify stale evidence.

The operation's dispatch check, knowledge revisions, processing decisions, and observed result commit together. Stop and newer context still prevent dispatch. A source correction after inspection rejects the stale decision. Repeating a committed operation returns its recorded result. Reviewing unchanged material does not publish a new memory change, increase support, or start another processing cycle.

This makes requested digestion and reconsideration available through Ada's normal task loop. It does not schedule continuous background inference. Pending imports and stale interpretations are durable triggers that requested work can inspect. Automatic bounded scheduling, reversible interpretation merging, and semantic consolidation comparisons remain unfinished.

Tests cover no-change digestion, duplicate receipts, stale-source rejection, changed-evidence repair, rollback on decision failure, paginated coverage, inaccessible evidence, and a coordinator task using the actual tools. Model judgment remains subject to behavioral evaluation.
