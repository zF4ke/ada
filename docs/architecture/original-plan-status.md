# Original memory and brain plan

This maps the ideas in [brain.txt](../notes/brain.txt), [memory-and-evaluation.txt](../notes/memory-and-evaluation.txt), and the memory chapters of [the original architecture](ada-architecture.tex) to the current implementation. The notes remain intact. This document records what the code does and where the broader vision still needs work.

## Memory, knowledge and delayed feedback

| Original idea | Current mechanism | Evidence and limits |
| --- | --- | --- |
| Retain conversation quietly and preserve its sources | Original owner and imported sources, exact quoted spans, separate interpretations and idempotent receipts | Conversation, continuity and source validation tests. Retention does not make a note an instruction. |
| A connected knowledge graph rather than a pile of summaries | Scoped statements, relationships with exact participants, groups, provenance and revision history | Graph exploration and candidate abilities are visible in Memory. Visual grouping does not prove usefulness. |
| Learn from results and later feedback | Task experience records link actual observations and exposed choices. New feedback can qualify those choices while unrelated exposure stays unassessed | Experience tests and the authored delayed-feedback cases. Causal attribution remains a model judgment. |
| Notice contradictions and revisit old understanding | Corrections create stale-evidence obligations. Triggered review examines imports, changed sources, feedback and outcomes | Current sources remain usable during intake. Stale interpretations cannot authorize dispatch. |
| Dreaming or background reconsideration | Durable automatic review jobs, with at most twenty triggers per batch and recorded attempts | Review yields to owner work. It does not run a constant idle inference loop. |
| Generate ideas and tell the owner when there is something worth saying | A review may retain proposed relationships or hypotheses, then use `report_memory_insight` for a material connection, contradiction or question | An admitted report must cite current selected evidence and actual batch triggers. Routine processing stays silent. A finding does not authorize another task. |
| Keep relationships from growing through repetition alone | New exact relationship duplicates identify the existing interpretation. Semantic paraphrases can be consolidated after inspection | Merge and undo preserve evidence, participant identities, scope, uncertainty, incoming exceptions and original histories. Copies are not independent support. |
| Skills emerge from relevant connected experience | Groups can represent candidate abilities and expose successful, failed and uncertain experience | Membership and exposure are not competence scores. The graph can retain overlapping abilities. |
| Retrieve relevant context instead of reading everything | Bounded lexical and semantic candidates, exact passages, required linked qualifications, actor selection and paged expansion | Retrieval, graph, live embedding and long-history benchmarks. The optional intermediate selector remains an evaluated alternative, not a claimed default improvement. |
| Test memory judgments independently | Authored critical cases, fresh seeded variants, strict answer oracles, model route identity, source/receipt checks and separate failure families | The [critical evaluation report](../research/2026-09-30-critical-memory-evaluation.md) retains failing routes and samples. Passing one model does not certify every model. |

The live review comparison used fresh delayed evidence at 100, 1,000 and 10,000 source records. Review and control answered all eighteen scoped questions correctly. Review added links and consumed substantially more calls and time. That experiment establishes working reconsideration and preservation of scope. It does not establish an accuracy benefit over the control. See [the measured review report](../research/2026-09-30-memory-review.md).

Task inspection also retains exact structured record and task identities independently of selection. The receipt stays on the genuine context offer when conversation history is compacted, and prior-task reads create durable context dependencies. These receipts do not make inspected evidence actionable or assign credit. Erasure follows them and the explicit identities in historical model requests, including tasks that ran before inspection receipts existed. Prose mentioning an identifier does not establish a dependency. Coordinator regressions cover passages, pending processing, evidence provenance and prior-task experience through inspection, compaction, completion and erasure.

## How an insight reaches the owner

`MemoryInsights.report` commits the finding and successful operation outcome in one transaction. The finding is Ada's observation, separate from owner input and authority. It records exact evidence revisions and triggering records. A retry returns the recorded outcome. An identical kind, normalized text, evidence set and trigger set reuses the finding. Meaningfully equivalent paraphrases still require model judgment; the database does not pretend to decide semantic equivalence.

The desktop polls authenticated pages of twenty findings. Chat entries open the cited revision and can be dismissed. The server retains independent notification and dismissal receipts for each durable client identity. A Windows notification does not dismiss chat. Dismissing the entry does not stop review or delete knowledge. Restart and reconnection retain these receipts. Current findings enter interpretation context as Ada observations, so the owner can answer a review question in normal chat.

Notification dispatch claims its durable receipt first. This prevents repeated Windows notices after reconnecting, but a crash between that claim and Windows dispatch can lose that one notification. The chat finding remains available. Changed or unresolved evidence hides a stale finding. Linked deletion removes the finding's text, references and delivery receipts.

The native insight test uses the real desktop, persistence worker, authenticated HTTP, IPC, evidence inspector and a real server shutdown/restart. It checks visible chat, exact evidence, retained notification receipts and view-only dismissal. Its report is authored fixture data committed through the admitted review operation. It does not claim a live model generated the finding.

## Installation, evolution and connected PCs

The original plan also described local tools, browser observations, images, screen sharing, self-change, deployment, clients and multiple knowledge replicas. Current Windows code has those mechanisms, with client/server role selection, remote authenticated connections, periodic bidirectional sync, assets, retained conflicts and revision history. Source workspaces and candidate evaluation support self-change on installed PCs. See the system maps and the installation, devices and development guides for their contracts and acceptance evidence.

Those implementation mechanisms do not mean every imaginable deployment target is shipped. A phone client, Linux or macOS desktop release, general autonomous external research, and independently deciding to change or deploy the application remain broader extensions. External work still needs owner authority. This release does not train model weights, invent learned numeric confidence scores, or certify abilities from repeated exposure. These limits remain visible instead of deleting the original ideas from the plan.
