# Ada discovery

Archived evidence. This document records an earlier discussion or installed build, not current instructions. Use the [current guides](../README.md) and [development guide](../guide/development.md) for ongoing work.

Status: initial synthesis for discussion, not an approved implementation specification.

Source: [brain.txt](../notes/brain.txt), the owner's original brief. Keep it intact. This document organizes that brief and records open questions; it does not replace it. The owner now prefers TypeScript and a minimal Electron client with a separate server. Database, model providers, and detailed deployment choices remain open.

## Purpose

Ada is a personal assistant and working partner for one owner. It should preserve and connect knowledge, perform useful work, learn the owner's preferences, and extend its capabilities. Its owner must be able to understand and challenge how it works.

## Desired outcomes from the brief

- Accept conversation, requests, and unorganized notes through the same chat. Sometimes receiving and remembering a note is sufficient; a reply should not be mandatory.
- Import bulk material, including existing Discord notes, preserve useful relationships, update knowledge, and assess whether the result supports later use. Minimize stale duplication.
- Manage context and select relevant knowledge and skills without continual manual steering. Distinguish reusable assets, such as visual components, from facts and experiences.
- Support model choice and investigate access through the named providers and subscriptions. Handle image input through capable models. Actual integration and subscription capabilities require verification.
- Produce visualizations and interfaces that the owner personally evaluates. Learn aesthetic preferences and reduce repeated corrections.
- Maintain continuity across devices and interfaces. Investigate desktop, terminal, mobile, web, temporary remote access, screen viewing, browser control, computer control, and Tailscale-connected machines.
- Research, use tools, delegate work where useful, and develop missing capabilities. Eventually use Ada to continue building Ada, including remote deployment when appropriate.
- Improve behavior and implementation through experiments and evidence, including real use and owner judgment. Test counts alone are not evidence of improvement.
- Keep checkpoints simple as a fallback for reverting changes. The owner understands that they do not undo external actions; comprehensive recovery machinery is not a design objective.
- Favor automatic approval within the owner's rules. Control spending and background work. Offer useful unsolicited observations without manufacturing urgency or repeatedly interrupting.
- Develop a comfortable personality while reasoning independently, challenging mistakes, and supporting the owner's success.
- Keep implementation comprehensible. Use explanations and diagrams where they help the owner understand decisions, behavior, and failure modes.

## Provisional vocabulary to resolve

These are proposed distinctions, not an agreed glossary or storage schema.

| Term | Proposed meaning | Question to resolve |
| --- | --- | --- |
| Source | Original message, document, image, or other imported material | What must remain recoverable after interpretation or deletion? |
| Memory | Retained information about an experience, conversation, or the owner | How do corrections, forgetting, and changing preferences work? |
| Knowledge | Claims and relationships Ada can use, with supporting evidence | How are uncertainty and conflicting sources represented? |
| Skill | A reusable ability with conditions for use and ways to assess results | What belongs in instructions, executable code, examples, or learned selection? |
| Asset | Reusable material such as a visual component or template | How is its origin, version, and suitability recorded? |
| Preference | A stated or inferred tendency in what the owner wants | When may an inference influence behavior, and how can it be corrected? |
| Improvement | A change with demonstrated benefit against an agreed criterion | Who evaluates it and what makes it eligible for deployment? |

## Design tensions to investigate

Project-wide owner constraint: concerns about oversimplification apply to every part of Ada. Keep the implementation understandable without omitting essential behavior, evidence, or distinctions. A small experiment may have narrow scope, but it must exercise the difficult interactions relevant to its question.

Planning workflow: continue defining the system in written discussion, then prepare the specifications and implementation plan. The owner understood the memory demonstration but disliked its page design and does not want further demonstration pages as a planning step. Do not create more unless requested. This feedback does not remove the eventual requirement for a high-quality interface and memory visualization, and it does not validate the prototype's implementation as Ada's architecture.

The owner rejected delivering weaker versions of the foundations merely to reach an early milestone. Taking longer is acceptable. Design the intended architecture and its difficult interactions first, explain it with useful diagrams and optionally LaTeX/PDF, then derive the implementation order. Intermediate experiments may resolve uncertainty without lowering the intended quality. The [superseded milestone proposal and correction](../design/foundation-milestone.md) preserve the distinction. Earlier explicit deferrals such as autonomous initiation, cloud operation, and Linux remain intact.

The following are assistant observations and proposals, not decisions made by the owner.

- Planning every detail before experimentation conflicts with learning from actual use. Investigate expensive-to-reverse choices early and use small, disposable experiments to resolve uncertain behavior.
- Broad self-modification can undermine the criteria used to judge improvement. Separate proposing a change, evaluating it, deploying it, and recovering from it; determine how much authority Ada has at each step.
- Adaptive behavior still needs dependable spending limits, access boundaries, and recovery mechanisms. Distinguish configurable behavior from guarantees the owner expects to hold.
- Minimizing duplication should not erase evidence or history. Investigate authoritative records with derived summaries and indexes that can be refreshed or rebuilt.
- Brain-inspired mechanisms and graph storage are hypotheses. Compare them with simpler alternatives on concrete retrieval, learning, and task scenarios.
- Proactivity consumes both money and attention. Investigate event-triggered work, explicit budgets, and learned interruption preferences before continuous background reasoning.
- Understanding every part imposes a maintenance and explanation cost on every dependency and abstraction. Include that cost when comparing implementations.

## Research questions

Research should answer a named decision, identify primary sources and limitations, and suggest a practical way to check the finding. Findings and decision status belong in the GitHub wayfinding map and its child tickets.

1. Which mechanisms and mistakes in existing harnesses can inform Ada's own implementation of execution, extension, context, model access, and interruption? Research is for inspiration and comparison, not selecting a harness to adopt or wrap.
2. What memory approaches handle corrections, provenance, changing preferences, bulk ingestion, and useful retrieval? Where do relationships materially improve results?
3. How can skill selection and preference learning improve without continually adding instructions or overgeneralizing from one correction?
4. How can self-improvement be evaluated through task outcomes, owner review, regressions, cost, and explanation quality? How can unsuccessful changes be reversed?
5. What state must survive device handoff, model switching, interruption, and machine failure? How should concurrent work behave?
6. How can shared chat distinguish notes, requests, tentative thoughts, and corrections with little user effort? What should happen when classification is uncertain?
7. Which cognitive-science findings, if any, suggest mechanisms worth testing against simpler engineering alternatives?

## Starting scenarios

Candidate exercises for discovery, not a committed implementation sequence:

- Receive a miscellaneous note without a conversational reply, then retrieve it in a later relevant discussion.
- Correct a remembered statement and check that future work uses the correction without losing its explanation.
- Learn a visual preference from feedback and apply it in a new context without treating it as universal.
- Encounter a missing capability, investigate it, prototype a solution, and demonstrate whether adopting it helps.
- Resume work from another device without repeating a completed external action.
- Decide whether a background finding deserves an interruption and account for the cost of producing it.

## Next conversation

The owner has confirmed that `brain.txt` is sufficient for discovery and does not want to provide more notes yet. Use that brief and clearly identified hypothetical scenarios. Additional personal examples are not a prerequisite. Use wayfinding to settle the planning destination, identify open decisions, and investigate the facts those decisions depend on before selecting a stack.

## Follow-up source

The [illustrated architecture proposal](../architecture/README.md) develops the selected behavioral direction into a candidate system design, with a PDF, editable diagram sources, a long-horizon simulation strategy, and explicit evidence gaps. It does not claim implementation readiness or completed experiments.

The [working agreement](../design/working-agreement.md) records the owner's authorization for independent progress and backtracking, consultation before drastic changes, later personal UI review, and short/long simulations during or after implementation.

The [self-improvement and toolkit direction](../design/self-improvement-and-toolkit.md) records provisional adoption, evaluation, simple checkpoints, development of missing capabilities, and possible custom or adapted applications for the owner. The application examples are possibilities to pursue when needed, not a committed feature backlog.

The [desktop and model direction](../design/desktop-and-model-direction.md) records the agreed Windows-first interaction direction, required spring motion, simple model controls, continuity, and shared-chat behavior. It separates agreed behavior from remaining implementation choices and assesses shadcn lint as optional development tooling. [Choose the first interaction and continuity expectations](https://github.com/zF4ke/ada/issues/8) holds the canonical resolution.

The [memory design exploration](../design/memory-exploration.md) preserves the later discussion's reasoning about emergent skills, delayed reinforcement, contextual connections, dreaming, graph visualization, and simplicity. Read it before proposing a memory architecture; its hypotheses and open questions are not settled implementation decisions.

The [hypothetical memory walkthrough](../design/memory-walkthrough.md) follows one task through delayed feedback, scoped correction, reuse, and possible consolidation. It identifies behavioral requirements and remaining questions; it is not a completed experiment or personal data about the owner.

The owner's subsequent memory and evaluation notes are preserved verbatim in [memory-and-evaluation.txt](../notes/memory-and-evaluation.txt). They propose an intermediate context-assembly pass, graph-like grouping inspired by Obsidian, shared knowledge underlying skills, and independent evaluation with benchmarks and different models. These mechanisms remain hypotheses to investigate.

The owner clarified that Ada will have its own harness. The earlier research framing around runtime reuse was the assistant's misinterpretation. Useful observations about other implementations remain evidence; their adoption recommendations do not guide this project. Checkpoints should stay simple and secondary, with no expectation that restoring local state undoes external actions.

The agreed wayfinding destination is a researched, defensible architecture and staged development plan for Ada. The [GitHub map](https://github.com/zF4ke/ada/issues/1) records the owner's clarified preferences and the decisions still open. Its child research tickets link to evidence on separate research branches; recommendations there are not adopted architecture decisions.

The whiteboard-defense reference supplied by the owner is https://x.com/mitchellh/status/2100249348345057389. Direct retrieval was blocked during initial discovery; do not treat this document as a verified account of the post. The owner's requirement to understand Ada stands independently of that reference.
