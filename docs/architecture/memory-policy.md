# Memory and context policy

Keep the original, interpret it with evidence, and retrieve what matters for the current decision. A large memory store should improve access to useful context without becoming a growing prompt pasted into every call.

## Sources and meaning

Owner messages, imported documents and observations retain their distinct origins. Statements describe meaning, scope and uncertainty. Relationships name participants and evidence. Experiences connect choices to outcomes and feedback. Groups organize references without copying their members into another summary.

An interpretation cannot manufacture owner authority. Direct instructions need owner evidence. A genuine quote still needs a faithful interpretation; structural validation cannot decide whether its meaning was understood correctly.

## Retrieval and selection

Search combines lexical matches, optional semantic segments, direct references, instructions and connected evidence. Candidate discovery is bounded and paged. Shared source lineage prevents several summaries from pretending to be several independent observations.

The working model selects exact revisions for a purpose and can inspect original passages. Required qualifications and challenges remain visible. A missing vector or limited page is reported as incomplete coverage, not evidence that no relevant material exists.

Context compaction preserves durable references and selected skill guidance. Original conversation, source text and tool results remain retrievable. Working summaries do not replace them.

## Corrections

A revision invalidates affected interpretations and publishes changes for active work. Exact dependencies catch changed selected material. Relevance review also considers newly useful information that was never selected before.

The task reviews bounded changes and keeps valid selection rather than rebuilding everything after unrelated intake. Admission and dispatch recheck current evidence. Unknown applicability stays unresolved until the model investigates it; it is neither permission nor proof of irrelevance.

## Dreaming and relationships

Recorded review can revisit old sources, retrieve related history, repair stale interpretations and propose supported relationships. It can also make no change. A daily revisit is not a guarantee that the whole corpus has been reviewed.

The [memory guide](../guide/memory.md#how-notes-get-selected) gives the current queue priorities, periodic rotation, timing, initial defaults and blocked-batch behavior. Scheduling picks starting records; model retrieval selects related evidence. The [decision map](maps/html/18-dreaming-selection.html) shows when each selection path applies.

No relationship quota or graph-density target drives completion. Repeated review does not increase confidence by itself. Scope, uncertainty, attribution and original evidence survive consolidation and undo.

## Learning and deletion

Exposure is separate from demonstrated usefulness. Feedback credits or challenges the addressed choices; ambiguous attribution remains unresolved. Candidate abilities retain supporting and contrary experience without an automatic competence score.

Superseded interpretations lose retrieval priority while originals remain inspectable. Explicit erasure follows dependent text, cached context, indexes and assets. Restore and sync honor deletion markers.

Source: [retrieval](implemented-retrieval.md), [knowledge records](implemented-knowledge.md), [review processing](implemented-processing.md), [review policy](../../apps/server/src/knowledge/review-policy.ts). [Validation](validation-plan.md) separates storage correctness from the quality of model judgment.
