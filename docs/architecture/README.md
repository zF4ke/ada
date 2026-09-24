# Ada architecture proposal

[Read the PDF](../../output/pdf/ada-architecture.pdf). The editable source is [ada-architecture.tex](ada-architecture.tex); diagrams are Graphviz source in [diagrams](diagrams). This is an architecture proposal with explicit evidence gaps, not implementation or reported simulation results.

The [architecture planning issue](https://github.com/zF4ke/ada/issues/9) tracks its status. Owner requirements and prior decisions remain in the linked map and design records. [The working agreement](../design/working-agreement.md) governs independent progress and consultation before drastic changes.

[Module contracts and persistence design](contracts-and-persistence.md) refines the PDF's high-level proposal with ownership, atomic writes, record families, and request/correction/stop/recovery traces. It is a later technical supplement; its refinements have not yet been folded into a new PDF revision.

Build from the repository root with `docs/architecture/build.ps1`. Requires Graphviz, Tectonic, and Poppler for rendering checks. Generated intermediate files go to `tmp/pdfs`; the final PDF goes to `output/pdf`.

The document uses the Windows Segoe UI font. Rebuilding on another machine requires that font or an intentional font substitution and renewed layout review. The report is not a reproducible application build or proof of the proposed mechanisms.

New mechanism reports are preserved on research branches:

- [Memory representation and retrieval](https://github.com/zF4ke/ada/blob/f62bf9e84f411c3f325cdee2d9bfef9bff426a79/docs/research/memory-mechanisms.md)
- [Execution persistence and recovery](https://github.com/zF4ke/ada/blob/7c3421f7169f8dcb21c368b89062e69fc4b67ae2/docs/research/execution-mechanisms.md)
- [Smooth Windows interaction](https://github.com/zF4ke/ada/blob/c0b4a671d98967dfed690ce570eb0f824506109a/docs/research/windows-interaction.md)
