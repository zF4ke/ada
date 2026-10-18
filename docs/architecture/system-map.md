# System atlas

Ada keeps evidence, conversation and durable work connected. These eighteen diagrams show the current boundaries and feedback loops. Open an HTML preview for a larger view, or use the SVG and PNG directly.

[Browse the visual collection](maps/index.html)  [Component reference](components.md)  [Current validation](../guide/validation.md)

![Ada client, server, knowledge, tasks and selected model](maps/svg/01-system-topology.svg)

## Choose a view

| Topic | Reading view | Image |
| --- | --- | --- |
| What Ada lets you do | [Preview](maps/html/01-system-topology.html) | [SVG](maps/svg/01-system-topology.svg)  [PNG](maps/png/01-system-topology.png) |
| Say it once | [Preview](maps/html/02-conversation-intake.html) | [SVG](maps/svg/02-conversation-intake.svg)  [PNG](maps/png/02-conversation-intake.png) |
| How evidence becomes guidance | [Preview](maps/html/03-memory-structure.html) | [SVG](maps/svg/03-memory-structure.svg)  [PNG](maps/png/03-memory-structure.png) |
| What enters one model call | [Preview](maps/html/04-memory-in-action.html) | [SVG](maps/svg/04-memory-in-action.svg)  [PNG](maps/png/04-memory-in-action.png) |
| Finish work with continuity | [Preview](maps/html/05-task-execution.html) | [SVG](maps/svg/05-task-execution.svg)  [PNG](maps/png/05-task-execution.png) |
| Build tools for the job | [Preview](maps/html/06-delegation-toolkit.html) | [SVG](maps/svg/06-delegation-toolkit.svg)  [PNG](maps/png/06-delegation-toolkit.png) |
| Bring your material | [Preview](maps/html/07-imports-documents.html) | [SVG](maps/svg/07-imports-documents.svg)  [PNG](maps/png/07-imports-documents.png) |
| Choose how Ada thinks | [Preview](maps/html/08-models-costs.html) | [SVG](maps/svg/08-models-costs.svg)  [PNG](maps/png/08-models-costs.png) |
| See and act deliberately | [Preview](maps/html/09-browser-screen.html) | [SVG](maps/svg/09-browser-screen.svg)  [PNG](maps/png/09-browser-screen.png) |
| Restore saved state | [Preview](maps/html/10-recovery-deletion.html) | [SVG](maps/svg/10-recovery-deletion.svg)  [PNG](maps/png/10-recovery-deletion.png) |
| Improve Ada itself | [Preview](maps/html/11-self-change.html) | [SVG](maps/svg/11-self-change.svg)  [PNG](maps/png/11-self-change.png) |
| Trace a result back | [Preview](maps/html/12-data-identities.html) | [SVG](maps/svg/12-data-identities.svg)  [PNG](maps/png/12-data-identities.png) |
| Keep your place | [Preview](maps/html/13-desktop-continuity.html) | [SVG](maps/svg/13-desktop-continuity.svg)  [PNG](maps/png/13-desktop-continuity.png) |
| Carry knowledge between PCs | [Preview](maps/html/14-devices-sync.html) | [SVG](maps/svg/14-devices-sync.svg)  [PNG](maps/png/14-devices-sync.png) |
| Let Ada remember when | [Preview](maps/html/15-scheduled-work.html) | [SVG](maps/svg/15-scheduled-work.svg)  [PNG](maps/png/15-scheduled-work.png) |
| Move the server home | [Preview](maps/html/16-home-migration.html) | [SVG](maps/svg/16-home-migration.svg)  [PNG](maps/png/16-home-migration.png) |
| Learn from what happened | [Preview](maps/html/17-background-learning.html) | [SVG](maps/svg/17-background-learning.svg)  [PNG](maps/png/17-background-learning.png) |
| How dreaming chooses its next batch | [Preview](maps/html/18-dreaming-selection.html) | [SVG](maps/svg/18-dreaming-selection.svg)  [PNG](maps/png/18-dreaming-selection.png) |

## How to read the maps

The same palette ties the views together. Mint marks the selected focus; gray describes ordinary components. A dashed connector indicates support, handoff or reconciliation, with its meaning explained in each view. Containers indicate ownership or runtime boundaries. Position and area never imply token percentages, memory counts or elapsed time unless labeled.

### What Ada lets you do

Inside the server boundary, durable tasks and retained knowledge outlive the desktop view. The selected model supplies inference; tools perform checked effects.

Source: [main.ts](../../apps/desktop/src/main.ts), [main.ts](../../apps/server/src/main.ts).

### Say it once

Read the original at left, then follow the branch to the consequences that apply. Remembering, replying and starting work can coexist.

Source: [interpreter.ts](../../apps/server/src/conversation/interpreter.ts), [store.ts](../../apps/server/src/store.ts).

### How evidence becomes guidance

An illustrative five-record evidence graph, not live owner data. Original messages support two distinct claims. Their relevant guidance is combined in a later revision while the original wording remains inspectable.

Source: [store.ts](../../apps/server/src/knowledge/store.ts), [consolidation.ts](../../apps/server/src/knowledge/consolidation.ts).

### What enters one model call

The cross-section shows kinds of context, not token percentages. Older history can be compacted; exact current inputs and required evidence remain explicit.

Source: [context.ts](../../apps/server/src/work/context.ts), [activation.ts](../../apps/server/src/knowledge/activation.ts).

### Finish work with continuity

The ribbon shows one execution cycle, not elapsed time. Observed results inform the next cycle or a supported completion.

Source: [coordinator.ts](../../apps/server/src/work/coordinator.ts), [store.ts](../../apps/server/src/work/store.ts).

### Build tools for the job

The lower branch develops a missing capability. Responsibility for answering the owner stays with the parent task.

Source: [skills.ts](../../apps/server/src/work/skills.ts), [tools.ts](../../apps/server/src/toolkit/tools.ts), [coordinator.ts](../../apps/server/src/work/coordinator.ts).

### Bring your material

The document stack separates original bytes from derived text and search indexes. Selected passages retain a path back to their source.

Source: [documents.ts](../../apps/server/src/work/documents.ts), [import-store.ts](../../apps/server/src/knowledge/import-store.ts).

### Choose how Ada thinks

Route choice and call accounting answer different questions. A retry is a separate attempt, and an uncertain charge remains uncertain.

Source: [service.ts](../../apps/server/src/models/service.ts), [accounting.ts](../../apps/server/src/models/accounting.ts).

### See and act deliberately

Each row describes a different observation channel. Native actions require a fresh identified window and the authority of the owner request.

Source: [browser.ts](../../apps/server/src/work/browser.ts), [screen-sharing.ts](../../apps/desktop/src/screen-sharing.ts), [screen.ts](../../apps/server/src/work/screen.ts), [screen-input.ts](../../apps/server/src/work/screen-input.ts), [AdaScreenInput.cs](../../apps/server/native/AdaScreenInput.cs).

### Restore saved state

Restore preserves later control decisions. Deletion has its own propagation trail; external actions cannot be rewound by restoring a database.

Source: [checkpoints.ts](../../apps/server/src/checkpoints.ts), [deletion.ts](../../apps/server/src/knowledge/deletion.ts).

### Improve Ada itself

The upper path prepares a candidate. Crossing the runtime boundary requires building, qualification and observation of the adopted result.

Source: [source-checkout.ts](../../apps/server/src/self-change/source-checkout.ts), [engine-host.ts](../../apps/server/src/self-change/engine-host.ts).

### Trace a result back

The ledger distinguishes identities that would otherwise be easy to conflate. It is a traceability guide, not a database schema.

Source: [index.ts](../../packages/protocol/src/index.ts), [store.ts](../../apps/server/src/work/store.ts).

### Keep your place

The lifelines separate local drafts, durable server receipts and open views. Reconnection reconciles delivery while preserving edited text.

Source: [conversation.ts](../../apps/desktop/src/conversation.ts), [local-state.ts](../../apps/desktop/src/local-state.ts), [presentation.ts](../../apps/desktop/src/presentation.ts).

### Carry knowledge between PCs

Two independent hosts keep separate execution and credentials. Verified knowledge can cross between them; conflicting revisions remain visible.

Source: [service.ts](../../apps/server/src/devices/service.ts), [transfer.ts](../../apps/server/src/knowledge/transfer.ts), [installation.ts](../../apps/desktop/src/installation.ts).

### Let Ada remember when

The timeline shows occurrence order rather than elapsed time. A schedule can deliver a reminder or start ordinary durable work.

Source: [store.ts](../../apps/server/src/scheduling/store.ts), [scheduler.ts](../../apps/server/src/scheduling/scheduler.ts).

### Move the server home

The bundle crosses an explicit old-home/new-home boundary. This operation moves a server home; routine knowledge sync does not.

Source: [home-migration.ts](../../apps/server/src/home-migration.ts), [home-availability.ts](../../apps/server/src/home-availability.ts).

### Learn from what happened

Evidence enters review and can lead to retained changes and an optional material report. Reports do not loop back as new evidence. Periodic rotation can revisit older material; a relationship is never required merely to fill the graph. Note, queue, search, link and feedback icons identify what each stage handles.

Source: [review-jobs.ts](../../apps/server/src/knowledge/review-jobs.ts), [insights.ts](../../apps/server/src/knowledge/insights.ts).

### How dreaming chooses its next batch

Read the pending-evidence decision first. Eligible changed evidence takes priority, with feedback before outcomes before other sources. Only an empty pending selection can use a due older-evidence batch. The queue icon identifies incoming changes; the clock identifies periodic rotation. Both paths use the configured batch limits. The [memory guide](../guide/memory.md#how-notes-get-selected) explains current-revision exclusions, timing, costs and controls.

Source: [review-jobs.ts](../../apps/server/src/knowledge/review-jobs.ts), [review-revisit.ts](../../apps/server/src/knowledge/review-revisit.ts), [review-policy.ts](../../apps/server/src/knowledge/review-policy.ts).

## Keep the atlas current

The [content manifest](atlas-content.json) owns labels, reading guides and source references. Small layout modules in [scripts/system_maps](../../scripts/system_maps) choose a visual grammar for each subject. [Diagram style](diagram-style.md) records the palette and qualification rules.

```powershell
python scripts/build-system-maps.py
node scripts/render-system-maps.mjs
```

The first command builds accessible SVG and self-contained HTML. The second serves a local preview at `http://127.0.0.1:5135/?export=1`. Open that address in the product browser to export every PNG at twice its display resolution and write `artifacts/atlas/geometry.json`. The renderer checks every text label against its canvas and node bounds. Review the actual images as well; geometry checks do not prove that a diagram tells the right story.

The maps describe implemented mechanisms. Their source links and the validation guide distinguish implementation from live qualification. Older design proposals remain historical records; they are not a second installation guide.
