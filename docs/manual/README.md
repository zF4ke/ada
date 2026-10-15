# Ada manual

The [PDF handbook](../../output/pdf/ada-manual.pdf) covers ordinary use of Ada 0.7.0. It has a short page for each practical question, three selected system diagrams and the current sample-data client screenshot. The full architecture collection stays in [System map](../architecture/system-map.md).

The maintained Markdown guides supply the current procedures. Update the relevant guide first, then reconcile its handbook section. Keep the manual focused on installation, conversation, tasks, memory, history, artifacts, computer use, schedules, recovery and multiple PCs. Development and release policy stay at the back.

## Build

Install a TeX distribution with XeLaTeX, then run from the repository root:

```powershell
python scripts/build-manual.py --render
```

The script finds XeLaTeX on PATH or in the normal per-user MiKTeX directory. Set `ADA_LATEX_ENGINE` to choose an explicit executable. It uses Segoe UI and Cascadia Mono when available, with TeX font fallbacks.

The optional `--render` flag needs PyMuPDF and Pillow in the Python environment. It renders every page and builds contact sheets. It does not start Ada, contact a model or install dependencies.

| File or folder | Purpose |
| --- | --- |
| `ada-manual.tex` | Typography, cover, contents and shared layout |
| `start.tex` | Installation, conversation and models |
| `work.tex` | Task controls, completion and context |
| `memory.tex` | Evidence, review, external history and imports |
| `tools.tex` | Files, artifacts, skills, browser and desktop |
| `home.tex` | Schedules, devices, migration and recovery |
| `reference.tex` | Updates, development and release evidence |
| `output/pdf/ada-manual.pdf` | Final handbook, relative to the repository root |
| `tmp/pdfs/manual` | TeX logs, page renders, contact sheets and render report |

## Review

Read both TeX passes for missing fonts, undefined references and overflow. Inspect all page renders, including the contents links, table edges, footer spacing and diagrams at reading size. Rebuild after changing a screenshot, banner or diagram. Keep only the finished manual in `output/pdf`; generated review files stay in `tmp/pdfs/manual`.
