# System atlas

[Guide index](../../README.md) | [PDF, seven pages](../../output/pdf/ada-system-atlas.pdf) | [Validation limits](../guide/validation.md)

These diagrams describe the implemented local system as of 26 September 2026. Arrows show the principal information or work flow, not every function call. The module sheet is a reading map and intentionally has no call arrows. Blue denotes the desktop, teal coordination, purple context and models, orange storage or external operations, and rose recovery.

## Whole system

![Whole system](atlas/01-system-map.svg)

The desktop submits commands through an authenticated local API. The server owns interpretation and work independently of the window. Models propose replies and operations; Ada checks current intent before executing tools. Knowledge contributes selected evidence to model context. SQLite records canonical state; retained assets hold document and image bytes. Floating views present the same underlying identities, rather than separate copies of tasks or knowledge.

This overview compresses persistence: intake, work, knowledge, usage and recovery all use storage. The single knowledge-to-storage arrow does not imply that knowledge is the only persisted subsystem.

## Conversation and work

![Conversation flow](atlas/02-conversation-work.svg)

Read the upper row left to right and the lower row right to left. A receipt commits the original input before interpretation. Quiet notes end after their interpretation is retained; ordinary replies need no task tool. Only task-producing consequences continue into the lower execution path. Corrections and Stops update existing intent. The checkmark means saved, not task complete. [Using conversation](../guide/conversation.md).

## Memory and learning

![Memory flow](atlas/03-memory-context.svg)

Sources support revisioned statements and relationships. Text search and optional embeddings offer candidates; task-specific activation selects useful evidence and records gaps. Experience relates the selection to outcomes. Later feedback may revise guidance, with scope and contrary evidence retained. Repeated exposure is not approval. Review is requested work, not an always-running dreaming process. [Memory guide](../guide/memory.md).

## Models and tools

![Model and tool flow](atlas/04-models-tools.svg)

The selected provider returns a proposal. Ada checks Stop, corrections and current resource ownership before dispatch. Tool results return as observations for subsequent work. A text-only response ends before tool admission. A failed or uncertain external action is recorded without claiming success. [Model guide](../guide/models.md) and [tool reference](../guide/tool-reference.md).

## Recovery and self-change

![Self-change flow](atlas/05-self-change.svg)

A requested change is built and evaluated separately. Exact package bytes are sealed before adoption. A safe point prevents two coordinators from acting at once. Schema changes must qualify against retained data and both packaged runtimes. Readiness determines adoption or recovery. Restore retains later owner intent and known effects; it cannot undo actions on the outside world. [Recovery guide](../guide/recovery.md).

## Windows client

![Desktop flow](atlas/06-desktop.svg)

The local outbox survives disconnection. Server updates feed mounted views; measured content retargets bounded native window motion. Manual resize, reduced motion and opaque fallback remain distinct paths. Browser sessions, shared screen frames and native input have different ownership and cancellation rules. [Capabilities guide](../guide/capabilities.md).

## Implementation map

![Module map](atlas/07-module-map.svg)

Use the [class inventory](class-inventory.md) for source links and the [development guide](../guide/development.md) for module responsibilities. Public command contracts live in `packages/protocol`; storage methods run in the persistence worker. These sheets omit field-level details so the main pipelines remain readable.

## Rebuild

Run `python scripts/build-system-atlas.py` with ReportLab and the Windows Segoe UI fonts installed. It writes SVGs here and the PDF in `output/pdf`. Render every PDF page and inspect it after layout changes. The generator checks node text height; that check does not replace visual review or checking that arrows describe actual behavior.
