# Diagram style

The atlas uses Ada's near-black, gray and aqua palette. It shares the product's Segoe UI typography and quiet borders. Color indicates focus rather than decorating every category. The [manual design specification](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/design/manual-redesign.md) records the current composition rules after the owner's visual review.

| Role | Color |
| --- | --- |
| Canvas | `#08090a` |
| Surface | `#121416` |
| Raised surface | `#1b1e20` |
| Text | `#e7ebee` |
| Secondary text | `#aab3bb` |
| Rule | `#3a4248` |
| Aqua accent | `#9ed6c6` |
| Accent surface | `#172824` |

## Choose a form that explains the mechanism

Containers explain server ownership and runtime boundaries. An illustrative evidence graph explains source support and later revisions. A cross-section explains working context without inventing fixed quotas. A phase ribbon explains repeated execution. Document stacks retain the distinction between original files and derived indexes. Ledgers explain identities and attempts. Lifelines explain reconnection. A loop explains review and learning.

Do not turn every subject into the same grid of rounded boxes. Cards identify components that need boundaries; ordinary steps can use unboxed labels. Shapes have a consistent meaning within each view. Mint marks a small number of focal elements. Unboxed text needs no decorative bullet or node dot. Numbered markers belong only to ordered processes. Keep visible words to semantic titles, node explanations and necessary relationship labels. Background context and qualifications belong in the linked reading guide or accessible description, rather than repeated subtitles and tiny footer notes.

## Geometry and reading order

The canvas is 960 by 600 pixels with a 32-pixel outer inset. Titles use 32 pixels; node titles use 22 pixels; explanations use 19 pixels and relationship labels use 18 pixels. Compact ledgers and context rows use 18-pixel explanations. PNG exports use twice the display resolution. Text wrapping uses the installed font metrics before the browser checks actual bounds. Connectors follow orthogonal routes with rounded corners and meet object or ownership boundaries. Dashed links need a reading-guide explanation.

Put outline icons inside their objects' heading groups, aligned with the first title line. Never scatter them around an arrow or below an unrelated paragraph. Ordered stages can use numbers in that same heading position. A decision diamond asks a question and labels each outgoing branch. A queue or clock identifies queued changes or a time-based revisit, with its name beside it.

A diagram has at most nine major nodes and twelve connections. Add a second view when extra detail would obscure the argument. No chart implies a measured quantity through position or area without saying what was measured.

## Sources and qualification

The content manifest records source files for every diagram and fails generation if a source is missing. Each SVG contains an accessible title and description. Each HTML preview is self-contained and reads without a network connection. The browser collection links to individual views.

After changes, rebuild, render in the product browser, check the geometry report and inspect the images. Text must stay inside its component and canvas; a one-pixel glyph-bearing tolerance is allowed. Inspect connectors, reading order and semantic accuracy separately. A successful renderer proves layout, not runtime behavior.
