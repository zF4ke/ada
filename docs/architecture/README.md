# Architecture

Start with the [system atlas](system-map.md) for a visual tour, [components](components.md) for code ownership, and [validation](../guide/validation.md) for what has actually been checked. The [HTML collection](maps/index.html) has individual SVG and PNG exports. The [mechanism guide](../guide/how-ada-works.md) explains the details that affect everyday use.

## Implemented system

| Area | Reference |
| --- | --- |
| Intake and conversation | [Conversation](implemented-conversation.md), [continuity](implemented-continuity.md) |
| Sources and memory | [Import](implemented-import.md), [knowledge](implemented-knowledge.md), [retrieval](implemented-retrieval.md), [images](implemented-images.md) |
| Durable work | [Execution](implemented-work.md), [delegation](implemented-delegation.md) |
| Learning | [Experience](implemented-experience.md), [processing](implemented-processing.md), [neighborhoods](implemented-neighborhood.md) |
| Model calls | [Model access](implemented-model-access.md) |
| Computer interaction | [Browser](implemented-browser.md), [Windows observation and input](implemented-screen.md) |
| State and boundaries | [Contracts and persistence](contracts-and-persistence.md), [runtime and desktop](runtime-and-desktop.md) |

The root [domain context](../../CONTEXT.md) defines the shared terms. [Architecture decisions](../adr) record decisions and their tradeoffs. [Memory policy](memory-policy.md), [schema notes](schema-notes.md) and [validation plan](validation-plan.md) provide focused detail.

## Maintaining the diagrams

The [diagram guide](system-map.md#keep-the-atlas-current) explains generation and product-browser export. [Style rules](diagram-style.md) keep the diagrams coherent while giving each subject a suitable visual form.

Current published diagrams live in `maps/`. The [PDF manual](../../output/pdf/ada-manual.pdf) explains ordinary use alongside selected system diagrams.
