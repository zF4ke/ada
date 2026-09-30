# Diagram source and scope

The current collection uses Ada's near-black background, quiet teal focus and Segoe UI. One panel explains one owner outcome, with five or six nodes. Supporting implementation details belong in the component reference.

The 13 existing filenames retain their subjects and inbound links. Their dense containers were replaced with short conceptual steps or paired relationships. Four additional panels explain devices and sync, scheduled work, server-home transfer and background learning. The earlier seven-sheet atlas remains historical.

## Semantic conventions

An arrow means the next step or the relationship described by the adjacent labels. Parallel rows describe separate relationships. Teal identifies a focal operation; a dark green surface identifies retained data. Text carries the meaning, so color is supplementary.

The diagrams deliberately omit individual API calls, table columns and retry iterations. Original bytes, current evidence, task identity, observed attempts, durable Stop, permanent erasure and uncertain external effects remain explicit in the diagrams or linked reference. The self-change diagram distinguishes request, evaluation, adoption and observation. Knowledge exchange and whole-home migration have separate panels.

## Reproduction

`atlas-content.json` is the editable label and layout source. `build-system-maps.py` validates source paths and writes accessible standalone SVG directly. Editable draw.io pages preserve nodes and connectors. `render-system-maps.mjs` renders PNGs from each SVG in memory, checks text bounds and overlap, validates editable exports, and verifies narrow-screen display without a network connection. It uses installed Chrome through Playwright.

Diagram assets contain no scripts or external dependencies. Reading documentation uses Markdown and PDF. Rendering may use an in-memory wrapper for image export, but writes no HTML files. Geometry and export reports are under `artifacts/atlas`. Read [validation](../guide/validation.md) for product acceptance evidence.
