# System atlas

[Guide index](../../README.md) | [Open the zoomable atlas](drawio/index.html) | [Editable draw.io document](drawio/ada-system.drawio) | [Feature directory](../guide/features.md)

These 13 canvases describe the implemented local system on 26 September 2026. Start with the system overview, then follow the relevant component. Each canvas answers a specific question. The [component reference](components.md) explains the data, actions, failure behavior and source files behind it.

Open `drawio/index.html` locally in a browser for offline pan and zoom. Drag to pan, use the wheel or + and - to zoom, and press F to fit. The original draw.io document has editable nodes, containers, labels and connectors. Open it in draw.io Desktop or diagrams.net. SVG and PNG exports preserve each entire canvas without pagination. GitHub displays the exports; download the HTML to use its interactive viewer.

## Whole system

[Open canvas 01](drawio/index.html#01-system-topology) | [Full-size SVG](drawio/01-system-topology.svg) | [PNG](drawio/01-system-topology.png)

![Ada system topology](drawio/01-system-topology.svg)

The nested boundaries show where components run and who owns their state. The Electron client communicates with a separate Node server. The server coordinates interpretation, tasks, memory, models and tools. The persistence worker owns SQLite transactions. Managed assets retain larger files. Models propose actions; the coordinator admits and dispatches them against current intent.

Blue identifies the client, teal runtime coordination, purple knowledge and model context, amber persisted data, rose controls and recovery, and gray external systems. Labels explain what each connection carries. Colors supplement the labels. The overview summarizes connections; detailed canvases expand them rather than implying that every function call is drawn.

## Conversation and work

| Canvas | Question it answers | Formats |
| --- | --- | --- |
| 02. Conversation intake | How does one input become a quiet note, reply, clarification or task change? | [Zoom](drawio/index.html#02-conversation-intake), [SVG](drawio/02-conversation-intake.svg), [PNG](drawio/02-conversation-intake.png) |
| 05. Task execution | What happens between a model proposal and an external effect, including a concurrent Stop? | [Zoom](drawio/index.html#05-task-execution), [SVG](drawio/05-task-execution.svg), [PNG](drawio/05-task-execution.png) |
| 06. Delegation and toolkit | How do independent tasks share resources, build a program and use it for the original goal? | [Zoom](drawio/index.html#06-delegation-toolkit), [SVG](drawio/06-delegation-toolkit.svg), [PNG](drawio/06-delegation-toolkit.png) |

The saved checkmark means the original input committed. It does not mean a task finished. Quiet notes can end without a reply or task. A task has its own identity and intent, independent of the current conversation. Stop changes durable intent before cancellation; a late observation cannot restart the task. See [conversation](../guide/conversation.md) and [tasks](../guide/work.md).

## Memory and learning

| Canvas | Question it answers | Formats |
| --- | --- | --- |
| 03. Memory structure | How do sources, statements, relationships, experience and emerging abilities connect? | [Zoom](drawio/index.html#03-memory-structure), [SVG](drawio/03-memory-structure.svg), [PNG](drawio/03-memory-structure.png) |
| 04. Memory in action | How is evidence retrieved, selected, checked for freshness and revised after feedback? | [Zoom](drawio/index.html#04-memory-in-action), [SVG](drawio/04-memory-in-action.svg), [PNG](drawio/04-memory-in-action.png) |
| 07. Imports and documents | How do bulk notes, Discord, PDFs and images become retained and usable evidence? | [Zoom](drawio/index.html#07-imports-documents), [SVG](drawio/07-imports-documents.svg), [PNG](drawio/07-imports-documents.png) |

Memory structure is an illustrated neighborhood, not a claim that every relationship follows one fixed pattern. Retrieval indexes are derived from retained records. An activation selects evidence for current work; ending it does not erase that evidence. Later feedback can change contextual guidance without treating repeated use as approval. Importing bytes, extracting text, indexing and interpreting are separate stages. See [memory and learning](../guide/memory.md).

## Models and tools

| Canvas | Question it answers | Formats |
| --- | --- | --- |
| 08. Models and costs | How do route selection, credentials, capabilities, attempts and spending connect? | [Zoom](drawio/index.html#08-models-costs), [SVG](drawio/08-models-costs.svg), [PNG](drawio/08-models-costs.png) |
| 09. Browser and screen | What can Ada observe and control through each of the three different access paths? | [Zoom](drawio/index.html#09-browser-screen), [SVG](drawio/09-browser-screen.svg), [PNG](drawio/09-browser-screen.png) |

Model discovery is not proof of account access. Unknown cost remains unknown. Browser sessions belong to tasks; sharing makes an owner-selected source available for requested frames; native Windows input has separate observation and action checks. See [models and costs](../guide/models.md), [capabilities](../guide/capabilities.md), and the generated [tool contracts](../guide/tool-reference.md).

## Recovery and self-change

| Canvas | Question it answers | Formats |
| --- | --- | --- |
| 10. Recovery and deletion | What can be restored, what must survive restoration, and what does deletion remove? | [Zoom](drawio/index.html#10-recovery-deletion), [SVG](drawio/10-recovery-deletion.svg), [PNG](drawio/10-recovery-deletion.png) |
| 11. Self-change | What evidence qualifies new code, how does ownership switch, and how does failure recover? | [Zoom](drawio/index.html#11-self-change), [SVG](drawio/11-self-change.svg), [PNG](drawio/11-self-change.png) |

Restoring understanding, restoring model settings and adopting code are distinct operations. Newer input, Stops, deletion markers and known effects constrain recovery. External actions do not rewind. A changed schema needs additional qualification using retained data and both actual runtimes. See [recovery and self-change](../guide/recovery.md).

## Windows client and data identities

| Canvas | Question it answers | Formats |
| --- | --- | --- |
| 12. Data identities | Which IDs and revisions connect inputs, knowledge, tasks, attempts and selected evidence? | [Zoom](drawio/index.html#12-data-identities), [SVG](drawio/12-data-identities.svg), [PNG](drawio/12-data-identities.png) |
| 13. Desktop continuity | How do drafts, navigation, reconnects, floating windows and native motion interact? | [Zoom](drawio/index.html#13-desktop-continuity), [SVG](drawio/13-desktop-continuity.svg), [PNG](drawio/13-desktop-continuity.png) |

Canvas 12 shows key logical record families, not every database column. The [component reference](components.md) and [class inventory](class-inventory.md) provide implementation links. The desktop's dismissed IDs affect presentation; they do not delete retained sources. Its outbox and draft are separate from server task state. See [getting started](../guide/getting-started.md) and [development](../guide/development.md).

## Rebuild and maintain

```powershell
python scripts/build-drawio-atlas.py
powershell -File scripts/export-drawio-atlas.ps1 -Drawio "C:\path\to\draw.io.exe"
python scripts/build-atlas-viewer.py
```

The Python generator creates native draw.io XML. The export script uses draw.io Desktop itself to render SVG and PNG, with each canvas's own dimensions. The viewer bundles those SVGs locally. No PDF or slide page controls the layout. Inspect every changed export and check that its connections still match the implementation. Generator changes overwrite hand edits, so preserve any manual draw.io layout changes in the source generator before rebuilding.

The previous seven-sheet atlas and presentation PDFs remain historical artifacts. This atlas replaces them as the current system explanation. [Validation limits](../guide/validation.md) still apply; diagrams are not acceptance evidence.
