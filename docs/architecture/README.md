# Architecture records

Start with the current [system atlas](system-map.md), [user guide](../../README.md), and [verification report](../guide/validation.md). The seven-page atlas replaces the older presentation PDFs as the current overview.

## Historical proposals and implementation reports

The records below preserve earlier decisions and incremental evidence. Their dated status statements may describe work that has since shipped. Use the current verification report for acceptance status.

The current runtime reports cover [source import](implemented-import.md), [knowledge records](implemented-knowledge.md), [retrieval in progress](implemented-retrieval.md), [conversation handling](implemented-conversation.md), [task execution](implemented-work.md), and [model access](implemented-model-access.md). Their evidence and limitations take precedence over the original proposal's implementation status.

Recent implementation reports describe [task experience](implemented-experience.md), [recorded memory processing](implemented-processing.md), [child-task delegation](implemented-delegation.md), [memory neighborhood inspection](implemented-neighborhood.md), [task-owned browser tools](implemented-browser.md), and [retained image inspection](implemented-images.md). The older PDFs predate these changes; use the system atlas above for the current overview.

[Foreground screen capture and input](implemented-screen.md) documents the Windows helper, actual input tests, and remaining desktop-automation limits.

[Read the system walkthrough](../../output/pdf/ada-system-walkthrough.pdf) for the clearer presentation diagrams. Its 20 pages distinguish implemented behavior from pending design, including task execution, Windows process ownership, memory, corrections, recovery, and simulations. Rebuild it with `python docs/architecture/build-walkthrough.py`, using ReportLab 5.0.1 and the Windows Segoe UI fonts. The builder checks text height; rendered pages also need visual review.

[Read the PDF](../../output/pdf/ada-architecture.pdf). The editable source is [ada-architecture.tex](ada-architecture.tex); diagrams are Graphviz source in [diagrams](diagrams). This is an architecture proposal with explicit evidence gaps, not implementation or reported simulation results.

The [implementation specification](https://github.com/zF4ke/ada/issues/17) is the canonical build handoff, with dependency-linked child tickets. The [architecture planning issue](https://github.com/zF4ke/ada/issues/9) records its resolution. Owner requirements and prior decisions remain in the linked map and design records. [The working agreement](../design/working-agreement.md) governs independent progress and consultation before drastic changes.

[Module contracts and persistence design](contracts-and-persistence.md) refines the PDF's high-level proposal with ownership, atomic writes, record families, and request/correction/stop/recovery traces. PDF revision 2 summarizes the selected methods; the supplements hold the detailed contracts.

The implementation design is specified in:

- [Executable schema proposal](schema.sql), [schema constraints and limits](schema-notes.md), and [focused verification](verify-schema.mjs).
- [Retrieval and learning policy](memory-policy.md), including source-aware selection, relation proposals, delayed feedback, and consolidation.
- [Runtime and Windows design](runtime-and-desktop.md), including the selected storage stack, provider/executor distinction, toolkit integration, and motion comparison.
- [Validation and long-history simulations](validation-plan.md), with concrete families and acceptance rules.

These documents select implementation methods and define how to reject or revise them when evidence fails. They do not report completed application simulations or final UI approval. [The implemented continuity walkthrough](implemented-continuity.md) tracks the first real client/server path and its current limits separately from the full proposal.

Build from the repository root with `docs/architecture/build.ps1`. Requires Graphviz, Tectonic, and Poppler for rendering checks. Generated intermediate files go to `tmp/pdfs`; the final PDF goes to `output/pdf`.

The document uses the Windows Segoe UI font. Rebuilding on another machine requires that font or an intentional font substitution and renewed layout review. The report is not a reproducible application build or proof of the proposed mechanisms.

New mechanism reports are preserved on research branches:

- [Memory representation and retrieval](https://github.com/zF4ke/ada/blob/f62bf9e84f411c3f325cdee2d9bfef9bff426a79/docs/research/memory-mechanisms.md)
- [Execution persistence and recovery](https://github.com/zF4ke/ada/blob/7c3421f7169f8dcb21c368b89062e69fc4b67ae2/docs/research/execution-mechanisms.md)
- [Smooth Windows interaction](https://github.com/zF4ke/ada/blob/c0b4a671d98967dfed690ce570eb0f824506109a/docs/research/windows-interaction.md)
- [Selected storage stack and Windows probe](https://github.com/zF4ke/ada/blob/31f79a814dc10d6b4530dfbcb39df7e5d32cef28/docs/research/storage-selection.md)
- [Affordable model and subscription adapter policy](https://github.com/zF4ke/ada/blob/2b5bd7ea747840a8129cc961cdc922cd7f3173e1/docs/research/provider-selection.md), including the free OpenRouter default candidate, Sophia's direct Zen route, and priority Codex subscription work.