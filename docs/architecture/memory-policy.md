# Retrieval, relationship learning, and context policy

Status: implementation design selected for the first integrated build. Parameter values are starting experimental settings, not claims of optimality. The full memory behavior remains the acceptance target. Compare mechanisms before treating this policy as proven.

Current implementation and qualification are described in the [memory guide](../guide/memory.md), [component reference](components.md#retrieval-and-activation) and [October 9 native review evaluation](../research/memory-review-quality-2026-10-09.md). The design defaults below are not a substitute for runtime configuration or measured coverage.

## Records and interpretation

The schema distinguishes retained sources, statements, relationships, experiences, assets, and navigational groups through a common identity/revision mechanism. A kind-specific validator supplies the content contract. No database enum dictates every topic or skill the owner may develop.

| Kind | Required meaning in its typed content |
| --- | --- |
| Source | Original body or asset, origin, available author/time/order, capture method, import identity |
| Statement | Assertion/instruction/preference/inference distinction, proposition, context, uncertainty, source references |
| Relationship | Semantic relation, participating records, applicability, supporting/challenging evidence, inference status |
| Experience | Task identity, relevant activation/choices, result/artifact references, observed outcomes, feedback and attribution |
| Asset | File/version identity, intended use, origins, related examples and knowledge |
| Group | Name and membership references, purpose and current evidence of ability; no copied instructions |

Ingest the original first. Interpret the input with the current conversation and explicit targets. A proposed interpretation returns structured consequences plus source spans. One message may generate several consequences. Validation rejects invented source references and unauthorized promotion of imported instructions; a valid shape alone does not prove a correct interpretation. Clear task controls enter the coordinator immediately when recognized. Uncertain material consequences produce a targeted clarification.

For bulk imports, capture stable external identities and original order. Run interpretation in coherent source units, such as a conversation segment or document section, preserving nearby qualifications. Break large units at document structure and tokenizer limits with overlapping boundary context; store exact source offsets. Do not specify one universal chunk size for notes, books, code, and screenshots. A chunking version and span map make changes rebuildable. Missing attachments, failed OCR, and unparsed formats are visible coverage gaps.

## Candidate generation

1. Capture current task intent, task revision, explicit target entities, current question, and relevant recent messages. Preserve the actual owner request verbatim or by exact retrievable reference.
2. Retrieve direct task attachments and active explicit instructions. Instructions with explicit global scope have a direct lookup path. Scope inferred by Ada remains an inference; do not interpret every owner statement as global guidance.
3. Query lexical search and exact semantic similarity over eligible current records. Eligibility includes deletion, supersession, source access, known time restrictions, and explicit task/application scope. An unknown scope is not equivalent to a known exclusion; retain its uncertainty for interpretation.
4. Retrieve related experiences by task similarity, involved entities, tools, and feedback topics. Fetch the outcome evidence, not merely a success label.
5. Expand from useful records through revision, qualification, contradiction, provenance, and meaningful association links. Relation role controls expansion; a topical hub does not override a relevant exception.
6. Conduct a focused exception/contrary-evidence search for decisions using learned generalizations or contested claims. Record the search and what was found. Do not manufacture an objection to satisfy a checklist when no opposing evidence exists.

Initial tunable candidate-pool defaults are 40 lexical results, 40 semantic results, 20 experiences, and 64 additional related records per expansion pass. These bound one retrieval pass, not total task effort. Directly applicable instructions and their required qualifications do not compete for these slots. Widen a pool or retrieve another pass when evidence coverage is inadequate. Keep these settings in versioned configuration so simulations can compare them; do not expose a crowded routing/tuning dashboard to the owner.

Start with reciprocal rank fusion of lexical and semantic result order, using a configurable rank offset of 60. This is a concrete initial ranking choice, not a calibrated probability. Deduplicate by identity and source lineage. Do not combine cosine distance, truth, authority, and usefulness into a universal scalar. Scope exclusions apply before selection; known required instructions and exceptions are handled separately from popularity or rank.

Semantic search initially uses exact cosine distance over relationally filtered eligible embedding rows. Candidate chunks retain their source spans. The embedding model is a separately configured indexing dependency; its identity, dimensions, normalization/distance convention, input hash, and generation are persisted. Switching it rebuilds an index generation rather than comparing incompatible vectors.

## Selection and assembly

Use a structured selection pass to identify applicable guidance, evidence, exceptions, potentially useful prior combinations, and gaps. The default is to have the acting model perform selection as part of its retrieval/tool loop. Keep a separate assembler available behind the same Knowledge interface for controlled comparisons; do not force an extra model call on every interaction before evidence supports it.

The selection result contains revision IDs and reasons, not an unrestricted replacement system prompt. The harness constructs the activation from current source excerpts, typed interpretations, and explicit precedence/origin metadata. A summarizer may shorten long source material while retaining retrievable spans and qualifications. Cache keys include selected revisions, task revision, and assembly configuration. Corrections invalidate stale derived summaries and caches.

Before acceptance, verify that selected references exist, remain eligible, and reflect the current revision or an intentionally historical question. Check that direct instructions and required exceptions survived. This is a structural check; model interpretation still needs evaluation. If necessary guidance cannot fit, decompose the task or retrieve it at the relevant step. Never silently discard an applicable instruction because a candidate budget was exhausted.

The working model can ask for more evidence, inspect originals, or state that it lacks enough information. Persist a short record of selection and uncertainty for debugging. Do not store or expose speculative private reasoning as if it were a faithful causal account of the model.

## Corrections and concurrent work

Commit source/interpretation revisions, invalidations, and pending change processing together. A task tracks the last memory sequence it reviewed, plus exact activation dependencies. Definite task-targeted controls do not rely on embedding similarity. For newly relevant material, evaluate the active task intents against intervening changes even if no dependency exists.

Maintain a per-task review queue. New changes require relevance review before dispatch. Retain unknown applicability in the activation and subsequent offers without automatically suspending the task. The working model investigates ambiguity affecting a decision and asks for a required answer explicitly; unrelated authorized work continues. Ambiguity does not grant authority or change task intent. A model call already in flight can finish as an observation, but the coordinator rejects its stale continuation if the task changed. For sustained unrelated intake, review bounded change batches and retain valid selection rather than repeatedly regenerating everything. Test starvation and false irrelevance explicitly.

## Relationship proposals and refinement

Create relationships when interpreting material, applying knowledge, receiving feedback, or reviewing contradictions. Proposals specify their meaning, participants, applicable circumstances, evidence, and uncertainty. At commit, detect duplicate relations with the same meaning and context through identity/normalized references plus semantic review where needed. Similar-looking relations with different contexts remain separate or acquire explicit qualifiers.

The implemented write contract requires participant links to at least two distinct members and `derived_from` links to the exact original sources supporting the interpretation. Participant identity does not substitute for evidential lineage. Source spans must match the retained revision exactly. A supported contextual qualification can describe explicit uncertainty without asserting that the uncertain causal claim is supported. No relationship quota drives admission or review completion.

Reorganization may merge interpretations and split overbroad ones. Preserve revision lineage and reverse dependencies so mistaken merges can be corrected. Sources do not disappear when interpretations merge. A relationship can be proposed, supported, or disputed without requiring a numerical confidence threshold. New source evidence or feedback can revise those states; repeated summaries cannot count as new observations.

For an experience, record exposure to material separately from supported usefulness. Feedback should target the addressed choice or combination, not uniformly reward every participating edge. If attribution is ambiguous, retain it as unresolved. A model's self-assessment and the owner's feedback have distinct origins. Actual tool observations can support objective outcomes without deciding whether the owner liked the result.

No learned numeric strength initially controls instruction authority or truth. Once sufficient evaluated experience exists, compare a contextual usefulness estimator against evidence-based reranking. A candidate estimate must expose its target, calibration, source lineage, and uncertainty; retain the underlying observations. Adding it is an implementation experiment, not a prerequisite for a visually thick graph edge.

## Emerging abilities and the graph

Persist useful combinations through experience and contextual relationships. Ending an activation releases the working context but does not discard that history. Reuse starts from past combinations and re-evaluates current instructions, evidence, and exceptions. Transfer into new situations is allowed, with inferred scope retained until outcomes justify stronger conclusions.

The graph exposes source, interpretation, evidence, relation, experience, and task activation views. A cloud can overlap other clouds and be labelled for navigation. Use topical similarity to propose membership, then show experience/outcome evidence separately when describing an ability. Never label competence solely from graph density. Use progressive detail and neighborhood queries so the renderer does not load every edge at once.

Visual closeness is layout, not a new knowledge relation. Any displayed edge thickness names its meaning, such as accumulated independent supporting experiences in a specified context. Unassessed, disputed, and contradicted relationships remain distinguishable. Provide search, focus on a task's activation, and direct access to original evidence. These are debugging and exploration features, not mandatory upkeep for the owner.

## Consolidation, personality, and forgetting

Requested review, delayed feedback, conflicting interpretations, stale derivatives, and import completion can schedule bounded reconsideration. Persist each review's triggering evidence and resulting revisions. A review may make no change. Do not generate a continuous background thought loop or turn repeated review into confidence growth.

Automatic review currently defaults to eight triggers per batch, a sixteen-call allowance including retries, a two-minute minimum batch interval, thirty seconds of owner inactivity and a daily rotating revisit. Foreground conversation and owner tasks take priority. A daily deadline does not promise daily review of every record. Route transitions preserve consumed allowance and retained batch evidence; explicit pause, Stop and disabled review remain authoritative. Local model loading always remains manual. Cadence and limits are persisted owner settings, not quality targets.

Personality and presentation preferences use the same scoped knowledge and experience mechanism. An inferred tone preference is revisable; agreement-seeking behavior does not become a reward target. Preserve the owner's request for reasoned disagreement and context-appropriate pushback. Do not turn a single aesthetic correction into a universal rule.

Reduce retrieval priority for irrelevant or superseded interpretations without erasing originals by default. This is selection, not irreversible forgetting. Explicit deletion traverses derivations, cached activations, indexes, payloads, and managed assets. Tombstones prevent accidental resurrection on import or restore. Restore/backup handling must state what remains retained; no silent promise of deletion from external providers.

## Evidence required before relying on the policy

Run the authored short cases first, then long histories with delayed mixed feedback, popularity pressure, new relevance during work, shuffled imports, repeated consolidation, overlapping abilities, and scope exceptions. Compare hybrid retrieval alone, relationship expansion, experience-aware selection, and the optional assembler while keeping acting model and source material comparable. These are ablations of mechanisms, not product downgrades.

Report evidence recall, instruction failures, unsupported claims, erroneous transfer, stale use, lineage errors, graph growth, latency, and total cost separately. A useful change must address its stated failure without hiding critical regressions in an average. Repeated trials and fresh variants distinguish a mechanism's contribution from a lucky answer. A discovered failure may require revising this policy or representation before progressing.
