# One request through Ada

Suppose you ask:

> Make a CSV with these figures, check the total and send it here.

## Save the request

The desktop queues a message identity. The server commits the original text before returning its saved receipt. Retrying the same identity does not create a second message.

## Start the work

Ada interprets the request and creates a task. The task receives the original source, selected context and core tools. It discovers specialized tools or skills only when needed.

## Execute and inspect

Before an action, the coordinator checks current intent and resources. The adapter runs it and retains the result. Ada reads the file back and checks the total.

If a tool rejects the request, the model gets useful error detail. A later correction or Stop can invalidate work before another action.

## Deliver and answer

Ada lists the verified file as a deliverable. Chat exposes the file, and the task's answer explains the result in terms of your request.

Completion must account for pending messages and unfinished requirements. A successful file write alone is not the finish line.

For the technical view, open the [visual system map](../architecture/system-map.md).
