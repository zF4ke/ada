# Ada manual

The dark [PDF handbook](../../output/pdf/ada-manual.pdf) covers ordinary use of Ada. It has a short page for each practical question, selected system diagrams and the current sample-data client screenshot. It explains the mechanisms that affect everyday use, including dreaming selection, context, task continuity and server lifetime. Grouped clickable contents, chapter openings and page numbers supply navigation. The full architecture collection stays in [System map](../architecture/system-map.md).

The [design specification](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/design/manual-redesign.md) applies Ada's palette and typography to the handbook and figures. It draws on Hyperframes' non-animation creative guidance for hierarchy and composition. Diagram icons stay with their object headings, and larger labels remain readable in the PDF. Editable SVG and self-contained HTML exports come from the source manifest and `scripts/system_maps/layouts.py`.

The maintained Markdown guides supply the current procedures. Update the relevant guide first, then reconcile its handbook section. Keep the manual focused on installation, conversation, tasks, memory, history, artifacts, computer use, schedules, recovery and multiple PCs. Development and release policy stay at the back.

## Build

Install a TeX distribution with XeLaTeX, then run from the repository root:

```powershell
python scripts/build-manual.py --render
```

The script finds XeLaTeX on PATH or in the normal per-user MiKTeX directory. Set `ADA_LATEX_ENGINE` to choose an explicit executable. It uses Segoe UI and Cascadia Mono when available, with TeX font fallbacks. It runs at least two TeX passes and repeats until the contents page numbers stabilize, with a maximum of four passes.

The build first runs `scripts/check-docs-encoding.py`. That check reads documentation and generators as UTF-8 and rejects common Windows-1252 decoding damage as well as invalid bytes. It can also run on its own before exporting documentation.

The optional `--render` flag needs PyMuPDF and Pillow in the Python environment. It renders every page and builds contact sheets. It does not start Ada, contact a model or install dependencies.

| File or folder | Purpose |
| --- | --- |
| `ada-manual.tex` | Typography, cover, contents and shared layout |
| `start.tex` | Installation, conversation and models |
| `mechanics.tex` | Receipts, server lifetime, context, tools, timing and sync |
| `work.tex` | Task controls, completion and context |
| `memory.tex` | Evidence, review, external history and imports |
| `tools.tex` | Files, JavaScript, artifacts, media, skills, connected tools and desktop |
| `home.tex` | Schedules, devices, migration and recovery |
| `reference.tex` | Updates, development and release evidence |
| `output/pdf/ada-manual.pdf` | Final handbook, relative to the repository root |
| `tmp/pdfs/manual` | TeX logs, page renders, contact sheets and render report |

## Review

Read the TeX passes for missing fonts, undefined references and overflow. Inspect all page renders, including the contents links, dark backgrounds, text contrast, table edges, page numbers and diagrams at reading size. Keep visible text useful; margins need no repeated product labels or version metadata. Rebuild after changing a screenshot, banner or diagram. Keep only the finished manual in `output/pdf`; generated review files stay in `tmp/pdfs/manual`.
