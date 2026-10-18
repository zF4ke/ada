# How Ada works in everyday use

These mechanisms explain what to expect when you save notes, leave work running or return later. Follow each guide for controls, limits and recovery steps.

## Saved does not mean finished

A saved receipt means the server retained your message. Interpretation, a reply, a task and background memory review are separate work. A note can be saved quietly without a reply. A provider error can still appear beside a saved message.

Closing the desktop does not stop the server. Server work can continue while the window is closed, but the PC must be awake and the server running. Messages still in a client's outbox are not yet server evidence.

[Conversation and processing states](conversation.md) explains receipts, errors, history and quiet notes. [Task execution diagram](../architecture/maps/html/05-task-execution.html) shows how an observed result informs the next action.

## Memory is retained evidence plus selected context

Ada retains original sources separately from interpretations. A correction revises current understanding while keeping its history inspectable. The model does not receive every stored note on every call. Retrieval proposes candidates; context selection chooses the evidence for the current question. Optional embeddings can help retrieve related wording; they do not replace the source or establish truth.

Dreaming is a separate background review of changed evidence and periodic older records. Its scheduler picks a bounded starting batch; the model searches related material and can retain warranted connections. It is not model training or a promise to read every note each day.

[Memory and dreaming](memory.md) explains the exact queue priorities, older-record rotation, settings, costs and graph meaning. [Context diagram](../architecture/maps/html/04-memory-in-action.html) shows what enters a call.

## Tasks retain intent and observed effects

A task can continue while you discuss something else. Pause, Stop and Resume change its retained intent. Stop survives restart and cannot undo an external effect that already happened. After interruption, Ada must reconcile uncertain effects before trying them again.

Long task histories can be compacted, with original requests and exact tool results retained for retrieval. A completed task means Ada accepted its result with evidence; it does not mean you approved the outcome. Give corrections and feedback when the result is wrong.

[Task controls and continuity](work.md) explains waiting, recovery, completion and model changes.

## Model choice affects capability and cost

The route determines account access, model capability, inference availability and billing. Tool effects still pass through Ada's own admission and records. An unavailable free route does not authorize a silent paid fallback. Unknown prices and subscription cost remain unknown rather than becoming invented charges.

The selected route handles background reviews too. Ordinary running tasks keep their own route until explicitly continued with a different model. Image and voice generation and optional embeddings have separate configuration. Local models must already be loaded by the owner.

[Models and supporting calls](models.md) explains those boundaries. [Model-route diagram](../architecture/maps/html/08-models-costs.html) separates route choice from recorded call accounting.

## Observation and control are separate

Screen sharing supplies frames. It does not itself authorize clicks or typing. A requested app task can use native background controls, then necessary brief foreground work in the same app. Brief foreground work shares Windows input and attempts to restore focus and the pointer before the next model decision. Support varies by app and operation.

Browser sessions and private workspaces can reduce interruption, but neither creates a universal second input seat. A skill supplies workflow guidance; a connected tool or installed runtime supplies the actual capability.

[Capabilities](capabilities.md), [background workspaces](background-workspace.md) and [connected tools](connected-tools.md) explain those differences and tested limits.

## Time, sync and recovery have their own rules

A reminder delivers text; a scheduled task starts work. The server must run to fire either. After downtime, an overdue recurring schedule delivers one catch-up occurrence and advances, rather than replaying every missed day.

Paired servers sync knowledge and managed files. Task execution, schedules and credentials stay on their host. A client connected to a remote server is different from an independent server with a synced knowledge copy. A whole-home migration deliberately moves one server's retained state.

Encryption protects covered retained data at rest. It does not isolate unlocked data from unrestricted programs running as your Windows account. Dismissal hides an item; deletion removes retained material and affected derivatives. Restoring a checkpoint must preserve newer Stop and deletion decisions, and cannot rewind external actions.

See [Schedules](schedules.md), [Devices and sync](../devices.md), [Home migration](moving-server.md), [Data protection](data-protection.md) and [Recovery](recovery.md).
