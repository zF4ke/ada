# Memory, reinforcement, and emergent abilities

This is the historical design discussion. Current retrieval, experiences, connected inspection and evidence-triggered review are implemented in the [memory guide](../guide/memory.md). The [verification record](../guide/validation.md) distinguishes behavior checks from remaining semantic evaluation. This records the argument and its qualifications from the discussion, rather than a verbatim transcript. The [memory decision](https://github.com/zF4ke/ada/issues/6) holds the canonical resolution. Historical proposals below retain their original context; the closure section records the owner's latest clarification. Definitions remain working distinctions unless also recorded in `CONTEXT.md`.

## Sources and reading context

- [Original owner brief](../notes/brain.txt).
- [Verbatim memory and evaluation notes](../notes/memory-and-evaluation.txt).
- [Connected-memory research](https://github.com/zF4ke/ada/blob/fc6deaeacc02e4cb0371cbf086548fb161f7e48e/docs/research/memory-context.md).
- [Delayed-feedback and association research](https://github.com/zF4ke/ada/blob/155bbe2c60112ce49f3963e592bf836299d38079/docs/research/memory-associations.md). This distinguishes primary evidence, software hypotheses, and proposed experiments. The linked research predates the implementation tests; see the current verification record for later runs.

The owner wants Ada's own harness and a connected body of knowledge. Other systems provide ideas and evidence, not a runtime to adopt. Simplicity means an understandable system that preserves necessary behavior; it does not authorize removing the distinctions discussed below.

## What the owner is trying to avoid

Conventional instruction packages can hardcode behavior, become stale, and acquire too much authority. Ada might then keep following an old package instead of using new knowledge or responding to corrections. The owner leans toward abilities emerging from connected knowledge and experience.

Preserving data alone is insufficient. The owner is particularly concerned about processing, accurate and efficient retrieval, digestion, forgotten instructions, and behavior drifting away from what they asked for. Original inputs should remain available by default alongside changing interpretations, with explicit deletion possible. This does not mean every retained input belongs in every model call.

Reinforcement must not create bias, suppress relevant data, or become an elaborate system of arbitrary scores. Frequent use alone is not evidence that a connection is helpful. The owner also wants to see memory as nodes and recognizable clouds whose properties make an emerging skill understandable.

## How the proposal changed during the discussion

The assistant initially proposed retaining reusable patterns while dynamically assembling task context. The owner emphasized emergence and challenged whether an assembly would simply be discarded after use. The proposal was refined to distinguish persistent connections, temporary selection, and retained experience.

The owner then emphasized that feedback may arrive much later, as a realization, and that this could motivate dreaming. This exposed a limit in focusing only on individual connections: feedback may concern a combination of choices. Retaining a small experience record lets Ada revisit that combination without turning it into an authoritative recipe.

The latest four-part outline is connected knowledge, experience records, context-sensitive selection, and an inspectable graph. The owner asks whether this is too simple. The assistant's current assessment is that it is a useful outline but insufficient as an implementation design. The four parts are not proof that the hard behavior is already specified or easy to build.

## Distinctions the design must preserve

### Retention, retrieval, and application

Losing information, failing to retrieve retained information, and misapplying retrieved information are different failures. Keeping originals helps retention. It does not guarantee that Ada will find or obey an instruction when it matters.

Blindly saving inputs for later interpretation can defer recognizing that an input contains an instruction or correction. The accepted direction is to interpret incoming material enough to identify relevant instructions, corrections, task relationships, and uncertainty, applying clear updates promptly. The depth and cost of that interpretation remain unresolved.

### Source, interpretation, and authority

What the owner said, what a document claims, what Ada inferred, and what a tool actually observed must remain distinguishable. These can belong to one connected body of knowledge without having identical authority or evidential value.

An explicit preference is evidence of what the owner wants. It does not automatically establish an external factual claim. A quotation or imported instruction does not automatically become an instruction from the owner. An inferred preference should remain revisable when the owner corrects it.

### Persistent relationships and temporary activation

The proposed persistent layer retains sources, useful relationships, corrections, and supporting or challenging experience. The active selection is the subset used for a particular task. A useful relationship can remain stored while inactive. It need not be loaded into every task or erased when a task finishes.

An experience record would retain enough about a task, the important material and choices involved, its result, and later feedback to permit explanation and reassessment. References to source versions can explain an earlier action even after knowledge changes. Exactly how much to record remains open; this does not require duplicating every prompt or recording every internal model operation.

Earlier combinations become evidence and candidate starting points for future assembly, rather than instructions that must be replayed. The original model-pass idea is still viable as a hypothesis: an intermediate model may help select and assemble context. Its extra latency, omissions, and potential to turn uncertain content into confident instructions require comparison with simpler retrieval.

### Connection strength, relevance, and truth

The owner proposes strength factors on connections. A possible meaning is evidence that a relationship helps in a particular situation. That is not the same as truth, instruction authority, temporary relevance, or how frequently a relationship was selected.

A rare explicit instruction may matter immediately. A familiar connection may be wrong for the current task. A graph algorithm or model must not silently replace these distinctions with one ranking score.

Begin by specifying what a relationship means, its applicable circumstances, and what supports or challenges it. A number may later summarize that evidence if it improves a concrete decision. The discussion does not select a scoring formula, prescribe a factor for every concern, or prove that plain-language evidence alone is sufficient at scale.

### Delayed feedback and attribution

Missing feedback is neither approval nor disapproval. A delayed observation should be attached to the relevant experience when possible. Participation in an assembly does not prove causal contribution to its outcome.

The concrete hypothetical example is a chart using a familiar palette, a truncated axis, and direct labels. Days later, the owner realizes the axis exaggerated the comparison but the labels helped. That feedback challenges the axis choice in context and supports the labels. It supplies no conclusion about the palette. A broad statement that the chart failed leaves the cause uncertain.

Some outcomes depend on combinations. Strengthening or weakening every pairwise connection uniformly would lose that information. An experience record is a candidate way to preserve combinations without prematurely introducing more elaborate graph structures.

A changed preference is also different from discovering that an earlier action was wrong. Later information should not automatically rewrite the historical explanation of why an earlier result was appropriate at the time.

### Reinforcement and contrary evidence

The proposed aim of reinforcement is better selection and application in relevant circumstances. Evidence that selecting material was appropriate and evidence that executing with it succeeded can diverge. A failure might arise from retrieval, procedure, tools, model execution, or a misunderstood goal.

Repeated retrieval, repeated summaries, and repeated model agreement about one event are not independent support. Positive feedback should not cause a context-specific pattern to dominate unrelated work. Rare contradictory evidence must remain discoverable even when a competing connection is popular.

The mechanism for finding underrepresented evidence is not solved by saying that all originals remain stored. Candidate retrieval, traversal, reranking, conflict detection, and stopping conditions still need design and validation. The system should be able to report insufficient evidence or seek more rather than manufacture certainty.

### Corrections, derivatives, and running work

Correcting a source or interpretation can affect summaries, indexes, cached context, related guidance, and tasks already underway. Saving a new value alone may leave behavior stale. Rewriting everything blindly could also destroy valid contextual exceptions.

The execution discussion established that relevant discoveries should update shared knowledge and reach affected running work. How to identify affected material, preserve useful history, and reconcile simultaneous updates remains an implementation question. A task's selected context is a working view, not an isolated knowledge silo.

## Dreaming as a possible review process

The proposed software meaning is selective reconsideration of past experience. New feedback, a contradiction, or an unresolved outcome could make an earlier experience worth revisiting. Review could propose new relationships, revised interpretations, or other results to inspect. It must be allowed to conclude that nothing should change.

The neuroscience research motivates hypotheses about reactivation, delayed attribution, and selective replay. It does not establish that unrestricted model reflection improves Ada, that generated dream content is evidence, or that external-memory associations are biological synapses. Ada is not changing the neural weights of a chosen external model through these operations.

An inferred realization can expose a contradiction already present in retained evidence. It does not become an independent observation merely because another pass generated it. Repeated review must not compound confidence without new support.

Dreaming remains exploratory. It is not required for recognizing current instructions, and does not commit the project to nightly processing or continuous autonomous thought. Review might initially be requested or associated with feedback or a bulk import. The existing distinction between triggered work and optional late-stage autonomous initiation still applies.

## Seeing a skill in the graph

A dense collection of design material can show a topic. An ability-oriented view additionally needs the situations in which material was applied, methods or tools involved, results, feedback, and exceptions. The graph can reveal candidate abilities as well as demonstrated ones; the visualization should distinguish them.

Clouds can overlap. The same principle may participate in interface design, diagramming, and presentations. Naming a cloud can aid navigation without creating a new authoritative instruction package or copying all its contents into a separate skill.

The proposed interface distinguishes durable relationships from the subset active during a selected task. Inspecting an edge explains its meaning, context, and evidence. If thickness represents strength, the display identifies what strength means. Layout movement is not a knowledge change, and visual closeness does not prove a useful relationship.

The requirement is both experiential and explanatory: the owner should recognize meaningful structures and use the view to understand why Ada acted as it did. A beautiful cloud that conceals the basis for its edges would not satisfy this.

## What remains underspecified

The current outline does not yet answer the following. These are design questions, not an instruction to create a separate service for each one.

1. What constitutes a unit of knowledge, how sources and interpretations relate, and how contextual scope and time are represented.
2. How candidate connections are created, challenged, updated, or removed without producing an unmanageable graph.
3. How retrieval finds applicable instructions, relevant support, and contrary evidence, and recognizes when it has too little information.
4. How task context is composed and refreshed without losing qualifications or repeatedly injecting irrelevant material.
5. How delayed feedback targets an experience and relevant choices without inventing causal credit or punishing unknown outcomes.
6. How corrections invalidate derived material and inform running tasks, including simultaneous or conflicting updates.
7. What a visualization's node, edge, cloud, activation, and strength actually mean, and how those meanings remain understandable as data grows.
8. Which observations justify consolidation, what revisions it may make, and how to detect self-confirming interpretation loops.
9. How graph-informed selection changes behavior compared with simpler retrieval, including computation, latency, bias, and missed evidence.

## Simplicity without losing the requirements

The four-part outline should guide explanation, not prematurely limit the design. A generic graph with one weight per edge and a model that repeatedly traverses it would leave several requirements unfulfilled.

The proposed next step is a behavioral model precise enough to walk through difficult cases before selecting a schema or implementing a production memory system. A small experiment should exercise meaningful difficulty: delayed partial feedback, a contextual exception, a later correction, rare contrary evidence, and an overlapping ability. Easy recall alone would not test the proposal.

Compare with a source-preserving retrieval baseline using the same information. Add connection-informed selection and later consolidation as distinguishable experiments. This comparison is a way to establish what each mechanism contributes; it is not a decision to discard the broader vision in favor of a basic search product.

No graph database, numerical learning rule, automatic cluster detector, retention policy for every execution detail, or complete learning architecture has been selected. The desired outcome is a design that carries these distinctions with as few understandable mechanisms as practical.

## Closure of the behavioral decision

On 2026-09-24 the owner accepted the three behavioral recommendations below. Transfer should emerge naturally from Ada's use of knowledge and experience, rather than require a manually authored transfer rule for each situation. Automatic reorganization is fundamental to the intended system. Inspecting connections is primarily for debugging and should not be required in normal use, where it would demand too much attention. This does not remove the desired memory visualization. The owner should be able to enjoy or explore it without auditing edges to make Ada useful.

The issue resolves a behavioral contract and records a recommended context-assembly experiment, not a complete storage implementation. The experiment below remains an engineering recommendation, not a completed validation or a separately confirmed owner choice.

The retained-source, prompt-correction, contextual-evidence, and emergent-ability requirements above remain the starting point. The accepted recommendations are:

1. Transfer: allow Ada to apply a lesson in a different situation when it can give a relevant reason, while retaining the transfer as an inference, checking exceptions, and respecting current instructions. Do not require approval for each generalization. Ask when uncertainty materially changes the action. A plausible transfer is not new outcome evidence.
2. Reorganization: allow Ada to revise interpretations, relationships, summaries, and reusable groupings without approval for every edit. Keep their source basis and meaningful revision history inspectable. Preserve original material by default. Do not silently turn consolidation into irreversible source deletion or erase contrary evidence merely because it complicates a summary. This follows the existing freedom-first direction; it does not select a new permission framework.
3. Explanation: keep ordinary conversation uncluttered, with an on-demand view of selected material, source origins, relevant corrections, transfer assumptions, and outcome feedback. These are recorded grounds for action, not a claim to expose a model's private reasoning or perfectly establish causation. Meaningful uncertainty can still be surfaced in the conversation when needed.

Recommended experimental commitment: use identical source material and tasks to compare source-preserving retrieval, selection augmented by relationships and experience, and an optional model-based context-assembly pass. Hold the available information, task model, and evaluation conditions comparable. Include delayed partial feedback, scoped exceptions, changed preferences, ambiguous attribution, a frequent distractor, rare contrary evidence, and a correction during ongoing work. Evaluate both resulting behavior and retained state, plus latency and cost. Predefine expected behavior for each case and inspect representative failures; do not rely on one model judge or the count of passing tests alone. Repeat uncertain cases enough to distinguish a mechanism's contribution from run variation.

This experiment is proposed work for later implementation, not a new demo page or evidence already obtained. It should determine which mechanisms earn their complexity without reducing the intended memory system to basic search. Storage, candidate generation, update propagation, and evaluation details still need a technical design after the behavioral decision.
