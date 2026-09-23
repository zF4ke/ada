# Connected memory and adaptive context assembly

Research for [Research connected memory and adaptive context assembly](https://github.com/zF4ke/ada/issues/3), part of [Ada: find a defensible architecture and staged development plan](https://github.com/zF4ke/ada/issues/1). Investigated 2026-09-23. This is a bounded literature and source review, not an Ada benchmark, implementation, or architecture decision.

## Finding

Three mechanisms warrant controlled experiments: source-preserving search, connected notes, and a model pass that selects and assembles context. They are separable choices. The evidence supports testing each addition against a strong search baseline; it does not establish that Ada needs a graph database or that rewriting every prompt improves quality.

The owner's graph metaphor describes relationships, tags, and shared knowledge. References between records can express that idea without choosing a storage engine. Contextual abilities can reuse the same knowledge through references. For a stateless model call, however, the relevant knowledge must still reach the model in its input or through tools during that call. Avoiding duplicated storage does not make an external model permanently learn Ada's preferences. Prompt caching might change execution cost, but does not establish new model knowledge.

The owner has already provided enough material for the following investigation. Examples below are synthetic probes derived from the brief, not asserted personal preferences.

## Evidence and its limits

| Primary evidence | What it establishes | Limit for Ada |
| --- | --- | --- |
| [LongMemEval, sections 5.2–5.5](https://arxiv.org/html/2410.10813v1) | The authors evaluate extraction, multiple sessions, time, updates, and abstention. In their experiments, replacing source sessions or rounds with summaries/facts often loses useful information. Adding extracted facts to search keys improves retrieval. Reader capability changes the useful amount of retrieved context. | These results support keeping original evidence available. They do not measure Ada's visual taste, procedural ability, or long-running corrections to derived assets. |
| [Anthropic contextual retrieval](https://www.anthropic.com/engineering/contextual-retrieval) | Adding generated context to chunks before embedding and BM25 indexing reduced reported retrieval failure at top 20 from 5.7% to 2.9%; adding reranking reduced it to 1.9%. | Vendor experiments, not independent Ada measurements. This is primarily indexing-time enrichment, not proof that a runtime model should rewrite the entire prompt. |
| [A-Mem, sections 3 and 4.4](https://arxiv.org/html/2502.12110v11) | Notes gain contextual descriptions, links, and evolving metadata. Its GPT-4o-mini ablation reports multi-hop F1 of 9.65 without links/evolution, 21.35 with links but no evolution, and 27.02 with both. | These benchmark and model results justify an ablation, not a universal gain or a reliable correction mechanism. The reported inference prices are not a current Ada cost estimate. |
| [HippoRAG 2](https://arxiv.org/html/2502.14802v1) | Combines passage and phrase relationships, model-assisted filtering, and graph traversal; evaluates factual and associative retrieval. | Useful inspiration for multi-step associations. The brain analogy supplies a hypothesis, not evidence of human-like memory or appropriate preference learning. |
| [Microsoft GraphRAG](https://microsoft.github.io/graphrag/) and its [paper](https://arxiv.org/abs/2404.16130) | Extracted entities and relationships support community summaries and questions about a whole corpus. | Corpus overview is a different task from identifying the latest valid owner preference. An indexing pipeline for global summaries should not become the default solely because both use graphs. |
| [IRCoT](https://arxiv.org/abs/2212.10509v2) | Interleaves retrieval and reasoning on multi-step QA; the paper reports improvements without additional training in its tested settings. | Supports adaptive retrieval as a candidate. It does not directly evaluate a separate prompt assembler or subjective abilities. |
| [Self-RAG](https://arxiv.org/abs/2310.11511) | Learns retrieval and critique behavior through training and reflection tokens. | Its trained mechanism cannot simply be assumed available in an arbitrary unchanged frontier model. Prompted imitation is a separate experiment. |

Source inspection adds two useful qualifications. [A-Mem's pinned implementation](https://github.com/agiresearch/A-mem/blob/ceffb860f0712bbae97b184d440df62bc910ca8d/agentic_memory/memory_system.py) stores content, tags, context, and links separately and asks a model to update neighboring metadata. This demonstrates a concrete linked-note mechanism. It does not demonstrate complete provenance or production durability. The constructor also attempts to reset its Chroma collection, a reason to treat the code as research material rather than adopt it unreviewed.

[Graphiti's pinned edge operations](https://github.com/getzep/graphiti/blob/13587ea382a86aa6e011ee537ce5e595d078b691/graphiti_core/utils/maintenance/edge_operations.py) attach source episodes and extracted validity timestamps, resolve duplicates, and invalidate conflicting edges according to time. These are useful mechanisms to inspect, not a truth oracle. [Zep's own facts documentation](https://help.getzep.com/facts) explicitly distinguishes timestamps from proof that a claim is true. It also distinguishes when a fact held from when the system learned about it. That matters when importing old messages after newer corrections.

## Candidate comparison

The following are Ada experiment proposals, not findings about implemented Ada behavior.

| Candidate | Mechanism to compare | Expected benefit hypothesis | Failure or cost to expose |
| --- | --- | --- | --- |
| Full relevant history, when it fits | Present original messages with dates and speakers | Gives a reference for information lost by extraction and retrieval | Noise, context length, repeated input cost; fitting does not guarantee correct use |
| Records and search | Preserve source messages; combine lexical and semantic retrieval; include source IDs and time | Strong baseline with inspectable evidence and few transformations | Missing indirect associations or separating a statement from its qualification |
| Enriched search | Add generated search descriptions while retaining original evidence | Better retrieval of implicit references | Incorrect enrichment changes what can be found; indexing cost |
| Connected notes | Add relationships/tags and retrieve relevant neighbors | Recover evidence that shares a meaningful relation without similar wording | False links, generic hubs, unnecessary neighbors, maintenance after corrections |
| Model context assembly | Model selects, orders, and optionally summarizes retrieved evidence | Adapt evidence and shared knowledge to the current task | Selection mistakes, lost exceptions, extra sequential latency, unsupported instructions |
| Combined links and assembly | Assemble over search plus related records | Complementary gains | More moving parts can hide which addition helped |

A graph database would be a later implementation decision about operations and scale. Even if links win, that alone does not select one. Conversely, storing all notes together does not require putting all notes into every model call.

## The intermediate model pass

Test a narrow version first. Supply the current request, relevant recent conversation, candidate memories, and source identifiers. Ask the assembler for selected evidence, applicable shared guidance, scoped exceptions, and unresolved conflicts. Keep evidence references in the resulting context. If essential evidence is missing, let it request another search rather than fabricate a bridge.

Compare that with an assembler allowed to produce unrestricted prose. The latter is closer to generating a fresh prompt, but risks converting a tentative memory into a confident instruction. An imported page saying how an assistant should behave remains source content; the assembler should not silently promote it to the owner's instruction. This distinction is about authority, not separate knowledge silos.

Possible benefits are fewer irrelevant passages, better disambiguation, and task-specific combinations. Possible losses are hidden omissions and compounded model errors. Using a cheaper model is not automatically efficient if it discards the detail the final model needs. Measure the whole pipeline with the same final model, including retries and additional retrieval.

A practical cost comparison is total indexing calls plus retrieval/assembly calls plus final-model input and output, amortized over actual reuse. Record wall-clock latency separately because an extra sequential call can slow a task even when token usage falls. No price, savings, latency, or quality claim is established for Ada. Experimental context-size controls are comparison conditions, not a proposed spending cap on triggered work.

## Shared baselines and contextual abilities

An experiment can represent a shared writing preference once and refer to it from several task contexts. A task may add a local exception while retaining that reference. For example, synthetic guidance might say "prefer concise prose," while a tutorial request needs fuller explanation. The exception must not overwrite the general preference or leak into an unrelated task.

Calling such a combination a "skill" remains provisional. It could include relevant examples, procedures, tools, and preferences, rather than a fixed instruction file. None of the reviewed evidence establishes the best activation mechanism for that combination. Compare explicit task tags, search-based activation, and model selection before choosing.

Referencing shared knowledge can reduce inconsistent copies in storage. Context assembly still needs to deliver the relevant meaning to the chosen model. If a generated task summary includes an older version of the baseline, the system has duplicated meaning even when the source has only one canonical record. Therefore the experiment must test derived summaries and cached contexts as well as the underlying notes.

## Corrections, provenance, and bulk ingestion

[W3C PROV-DM](https://www.w3.org/TR/prov-dm/) distinguishes entities, activities, derivations, revisions, and primary sources. It provides vocabulary for tracing transformations; adopting its complete schema is unnecessary for this investigation. The following are proposed behavior requirements to test, not a prescribed database schema.

- Keep the original source distinguishable from extraction, inference, summary, and owner instruction. Record which source versions contributed to a derived item and what process produced it.
- Treat a changed preference, a factual correction, a local exception, and an unresolved contradiction differently. A later arrival is not necessarily a later event or more authoritative statement.
- When a source changes, find affected summaries, shared guidance, retrieval metadata, and assembled-context caches. Mark them stale or rebuild them. Preserve enough history to explain prior behavior without treating an old claim as current.
- Keep uncertain inferences visibly uncertain. Repetition across model-produced summaries must not count as independent corroboration.
- For a bulk import, retain original message order, speaker, timestamp, attachments, and stable source identifiers where available. Missing metadata should stay missing rather than be invented.
- Make import retryable. Re-importing the same source should not multiply memories or make repeated copies look like stronger evidence. Similar wording can refer to different events, so semantic deduplication needs a way to retain both sources and undo a mistaken merge.
- Compare chronological and shuffled ingestion. A system should not declare an old imported preference current merely because it was processed last. Interrupt and resume an import, then compare its usable state with uninterrupted ingestion.

These are connected-memory maintenance problems regardless of storage choice. Checkpoints alone do not answer which derived items depend on a correction, and a blanket rollback could remove valid newer knowledge along with the mistake.

## Small experiment set for the next decision

Use an authored synthetic corpus with known source spans and expected behavior. Generate distractors separately from the hand-checked answer key. Include a small corpus that fits in context and a larger version with the same relevant evidence. No further owner notes are required.

1. **Retrieval and assembly ablation.** Compare source-preserving hybrid search, enriched search, links alone, assembly alone, and links plus assembly. Include direct recall, two-step associations, a whole-corpus question, a question needing no personal memory, and an unanswerable question. Where feasible, include full-history context. Keep the final model and task set fixed; report retrieval evidence recall separately from final-answer correctness.
2. **Shared guidance and exceptions.** Synthetic baseline: concise writing. Exceptions: an explanatory tutorial and a deliberately detailed reference document. Give two activities access to the same baseline, then change it. Check correct activation, source traceability, exception scope, and whether both activities use the update without copying stale guidance. Judge observable output against the authored instruction, not whether it resembles an evaluator's taste.
3. **Correction and import stress.** Synthetic messages first prefer dark layouts, later request light layouts for daytime use, and then correct an earlier statement. Include an old export imported last, duplicate exports, an ambiguous speaker, a negated statement, a tentative idea, a quoted instruction, and a missing attachment. Query current and historical preferences. Check derived summaries, wrong merges, import retries, interruption recovery, and stale context reuse.

For each condition record supported-answer correctness, missing evidence, unsupported claims, stale-claim use, source-span correctness, exception leakage, abstention, import loss/duplication, total calls/tokens, indexing cost, and median/tail latency. Save the exact corpus, model identifiers, prompts, retrieval configuration, raw results, and run date. Repeat stochastic conditions and report per-case differences so a single aggregate cannot hide correction failures. Independently review disputed judgments; models from different labs can provide disagreement signals but are not ground truth.

Suggested promotion rule for a later prototype: an addition must improve the specific failure class it targets, preserve provenance and correction behavior on the authored probes, and expose its added cost and implementation complexity. No numerical acceptance threshold is settled here. These probes can reject a mechanism; passing them does not prove general memory quality or learn the owner's actual visual preferences.

## Remaining uncertainty

No system was executed and no benchmark was reproduced in this investigation. Paper comparisons use different corpora, model generations, metrics, and retrieval budgets. Current source inspection covers specific mechanisms, not a security, reliability, or license audit. The report does not establish optimal chunk size, graph structure, model routing, forgetting policy, or how to evaluate subjective taste without eventual owner use.

The next defensible decision is which of these experiments to run. Choosing a graph database, an unrestricted prompt rewriter, or a complete memory architecture would go beyond the evidence gathered here.
