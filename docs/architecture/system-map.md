# What Ada can do

[PDF manual](../../output/pdf/ada-manual.pdf) | [Editable collection](drawio/ada-system.drawio)

Tell Ada something worth keeping, ask it to do work, or give it material to learn from. Its server keeps the knowledge and task history, so closing the client does not end the work.

![What Ada lets you do](drawio/01-system-topology.svg)

## Find the part you need

Each diagram fits one page. Choose an SVG below for a full-size image, or read the collection in the PDF manual.

| You want to… | Diagram |
| --- | --- |
| Understand the whole system | [What Ada lets you do](drawio/01-system-topology.svg) |
| Send a note, a question or a task | [Say it once](drawio/02-conversation-intake.svg) |
| See what a memory is based on | [Memory with evidence](drawio/03-memory-structure.svg) |
| Use relevant knowledge without reading everything | [Use the right memory](drawio/04-memory-in-action.svg) |
| Keep a task moving and inspect its outcome | [Finish work with continuity](drawio/05-task-execution.svg) |
| Let Ada build a missing capability | [Build tools for the job](drawio/06-delegation-toolkit.svg) |
| Bring images, documents or exported notes | [Bring your material](drawio/07-imports-documents.svg) |
| Choose a model and understand its charges | [Choose how Ada thinks](drawio/08-models-costs.svg) |
| Share a screen or let Ada use an app | [See and act deliberately](drawio/09-browser-screen.svg) |
| Restore a checkpoint or erase material | [Restore saved state](drawio/10-recovery-deletion.svg) |
| Let Ada improve its own implementation | [Improve Ada itself](drawio/11-self-change.svg) |
| Trace a result back to an input and attempt | [Trace a result back](drawio/12-data-identities.svg) |
| Keep your draft and reconnect after an outage | [Keep your place](drawio/13-desktop-continuity.svg) |
| Exchange knowledge between PCs | [Carry knowledge between PCs](drawio/14-devices-sync.svg) |
| Get a reminder or run recurring work | [Let Ada remember when](drawio/15-scheduled-work.svg) |
| Transfer the server to a new PC | [Move the server home](drawio/16-home-migration.svg) |
| Learn from feedback and useful connections | [Learn from what happened](drawio/17-background-learning.svg) |

## A few distinctions that matter

**Saved** means your original message is retained. Task completion has its own result. Dismissing a task hides it from your view; stopping it changes its durable intent.

Knowledge sync lets independent servers exchange revisions and reconcile concurrent changes. Tasks and credentials stay with their server. A [server-home transfer](../guide/moving-server.md) moves the retained database, assets and history into a fresh home instead. Unfinished work and schedules arrive paused.

Memory keeps originals, interpretations and supporting evidence separate. Background reviews can connect records, question contradictions and retain lessons with a scope. Routine reviews stay quiet; a material insight can appear in chat with its evidence.

For setup and day-to-day use, read the [feature directory](../guide/features.md). For code entry points, use the [component reference](components.md). Diagrams explain behavior; [validation](../guide/validation.md) records what was actually tested.

## Edit or rebuild

The [manifest](atlas-content.json) owns labels, sources and grouping. The generator writes standalone SVG and editable draw.io pages directly. The PNG exporter renders each SVG in memory, checks its geometry, and saves the image. Reading formats are Markdown and PDF; generation creates no HTML documentation.

```powershell
python scripts/build-system-maps.py
node scripts/render-system-maps.mjs
python scripts/build-manual-pdf.py
```

The PNG renderer uses Playwright with installed Chrome. Each SVG has an accessible title and description and renders without a network connection. The earlier seven-sheet atlas and presentation PDFs are historical artifacts, replaced by these 17 diagrams.
