# How Ada works as a whole

[Manual (PDF)](../../output/pdf/ada-manual.pdf) | [System overview](../architecture/drawio/index.html#01-system-topology) | [Feature directory](features.md)

Read this chapter once before the individual guides. It follows the same information through the system, so the diagrams have a shared story. The examples describe intended requests and implemented mechanisms. They are not transcripts of a particular successful model run.

## Start with the map

Ada has a Windows client and a separate local server. The client handles typing, navigation and presentation. The server interprets inputs, coordinates work, assembles model context and records what happened. Closing the window does not close a task.

![Whole-system map](../architecture/drawio/01-system-topology.svg)

[Explore this map at full size](../architecture/drawio/index.html#01-system-topology). The large enclosing boxes are process boundaries. The external boxes identify providers, workspace files and effects outside Ada's database. Follow a connection's label to see what crosses that boundary.

## A note becomes retained evidence

Suppose you type, "I have to submit my thesis outline by Friday. Just noting it for now."

The desktop saves a command identity in its local outbox and sends the input. The server commits the original source and a receipt. Only then does the saved checkmark appear. If the response is lost, retrying the same command does not create a second input.

The conversation interpreter reads the source with nearby conversation, relevant knowledge and current tasks. It can retain a deadline as a contextual statement without starting a task or replying. Its interpretation remains linked to the original words. The model can misunderstand, so the source and later corrections remain available.

![Conversation intake](../architecture/drawio/02-conversation-intake.svg)

[Inspect the intake branches](../architecture/drawio/index.html#02-conversation-intake). The quiet-note branch ends without a work loop. Retaining the deadline does not schedule a notification. Continuous autonomous reminders are outside the current implementation.

Dismissing this input hides it in the client. It does not delete the source, cancel related work or guarantee exclusion from future model context. History reveals hidden inputs without submitting them again. Permanent deletion is a separate operation.

## Retention is different from context

The whole database is not sent to a model on every turn. Ada retrieves eligible candidates using text, optional embeddings and meaningful relationships. The acting model selects relevant evidence and records its purpose. A task activation identifies the exact records and revisions chosen for that work.

[Memory structure, canvas 03](../architecture/drawio/index.html#03-memory-structure) explains what is retained. [Memory in action, canvas 04](../architecture/drawio/index.html#04-memory-in-action) explains what enters a particular task's context. The distinction matters when you ask, "What do I need to finish this week?" The saved deadline can be found later without leaving the original message permanently visible.

Embeddings are a derived search aid. They do not replace evidence, create instructions, or make retrieval infallible. A changed preference creates a revision and can invalidate selected context before another action. An old statement can remain historical evidence without remaining current guidance.

## A request becomes independent work

Now ask, "Use my notes to draft the thesis outline. Save a document and check that it includes my research questions."

Interpretation can create a task with its own goal, model, revision and intent. The coordinator claims eligible work, assembles current context and calls the selected model. The response may propose a file operation. That proposal has not yet changed a file.

Before dispatch, Ada records the operation, checks current intent, validates selected context and claims resources. The adapter performs the admitted action. Its observation returns to the coordinator and is retained for the next step. Completion needs evidence for the requested result, not just a confident final sentence.

![Execution and concurrent Stop](../architecture/drawio/05-task-execution.svg)

[Follow the sequence at full size](../architecture/drawio/index.html#05-task-execution). Read downward to follow time, and horizontally to follow a message between participants. The lower section shows Stop arriving while an operation is active.

A second conversation can happen while this task continues. A correction or Stop changes the identified task's durable intent. If Ada crashes after an external action but before saving its result, the action may be uncertain. Recovery must inspect the evidence instead of assuming the action never happened and repeating it.

For long work, context compaction retains a shorter handoff. Earlier operation history stays readable. It does not replace canonical intent or erase source evidence.

## A missing ability becomes child work

Suppose a later request needs a book-notes program Ada does not have. A development child can build and check a program with a manifest, declared actions, schemas and versioned operational state. The parent retains the original outcome and waits for the child result.

The parent must then use the checked program and verify the outcome. Building a program alone does not complete the original request. Its app data belongs to the program; Ada's knowledge stores relevant references and interpretations. Opening or pinning its view uses the same application identity.

[Canvas 06](../architecture/drawio/index.html#06-delegation-toolkit) connects parent work, child work, resource claims, release checks, state and owner interaction. [The toolkit guide](capabilities.md#personal-toolkit) explains how to request and use these programs.

## Sources and observations enter through distinct paths

Bulk imports retain original text, IDs and progress before digestion. Discord preparation preserves message origin and order. PDF extraction produces page evidence; image inspection needs an enabled vision-capable model. A completed import is not proof that Ada understood every record. [Canvas 07](../architecture/drawio/index.html#07-imports-documents) follows these stages.

Browser work uses a task-owned session. Screen sharing makes a selected window or screen available for requested frames. Native input acts against a fresh, checked Windows observation. These have separate ownership and cancellation rules. Sharing is not continuous model observation, and it does not itself enable mouse or keyboard control. [Canvas 09](../architecture/drawio/index.html#09-browser-screen) compares the three paths.

Model requests across these paths produce accounted attempts. Route selection controls which provider and capability can be used; free-route failure cannot silently enable paid inference. Subscription usage, estimated API prices and observed charges remain distinguishable. [Canvas 08](../architecture/drawio/index.html#08-models-costs) explains routing and accounting.

## Feedback changes later behavior

After reading the outline, you might say, "This structure helped, but next time keep the background section shorter. That advice is for outlines, not the final thesis."

Ada can connect that delayed feedback to the relevant experience and revise guidance with its scope. The original task, selected evidence and result remain inspectable. Repeating the same structure without feedback is not evidence that you approved it. A useful ability can emerge from connected evidence and experience without copying that material into a permanent authoritative recipe.

[Canvas 04](../architecture/drawio/index.html#04-memory-in-action) shows this return from outcome to later knowledge. Requested review can examine retained experience; this is not an always-running dreaming loop.

## Recovery and self-change preserve different things

A checkpoint retains compatible local data and assets. Restoration reconciles newer inputs, Stops, deletions and known effects. It cannot unsend a message or undo an external website change. Model settings have a separate restoration preview because changing routes can change access and costs. [Canvas 10](../architecture/drawio/index.html#10-recovery-deletion) separates those operations from permanent deletion.

A code improvement follows a different path: baseline and candidate workspaces, retained evaluation criteria, exact staged bytes and a safe point. A compatible module change differs from a whole-engine package. A schema change adds forward/reverse qualification on data copies and actual runtime probes. Readiness determines adoption or recovery. [Canvas 11](../architecture/drawio/index.html#11-self-change) shows the branches and failure path.

## Connect the diagrams to the code

[Canvas 12](../architecture/drawio/index.html#12-data-identities) follows the identities connecting command receipts, knowledge revisions, tasks, operation attempts and activations. [Canvas 13](../architecture/drawio/index.html#13-desktop-continuity) returns to the desktop: mounted input, outbox reconciliation, committed events, native geometry and separate window lifetimes.

Use the [component reference](../architecture/components.md) for input/data/action/output detail and source links. Use the [feature directory](features.md) to find a capability by what you want to do. The individual guides explain its controls, examples and limits. The [verification report](validation.md) distinguishes working mechanisms from unfinished acceptance work.
