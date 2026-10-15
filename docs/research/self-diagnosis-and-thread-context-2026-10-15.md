# Self-diagnosis and recent thread context

The owner reported that Ada could not explain its own `invalid_input` failure, missed question alerts, chose an expensive screenshot model, asked the owner to scroll its UI and stopped reasoning after task completion. This investigation follows issue [55](https://github.com/zF4ke/ada/issues/55).

## The observed failure

The October 15 message at 01:56 UTC was retained, but its handling failed. The final model call requested `inspect_knowledge` over UTF-16 offsets 0 through 16000. The referenced source contained 1670 units. The passage reader correctly rejected the range. The conversation loop treated this read error as a terminal interpretation failure and retained `Error.message`, which was only the worker control code `invalid_input`. Its deliberate validation detail was carried separately across the worker boundary and then lost.

A disposable-database replay reproduced the exact symptom in under one second. It failed with `Expected recoverable read feedback, got invalid_input`. After the fix, the same model turn receives the precise read error and can answer without creating a task. Repeated invalid reads retain a useful final explanation instead of spinning indefinitely.

The difference between Ada and this coding thread was partly evidence access. This investigation could inspect the rejected model call, look up the source length, read both sides of the worker boundary and run a replay. Ada's next conversation had only the generic failed handling record and no direct diagnostic lookup. This does not establish that a model will always diagnose every failure correctly. It identifies information and feedback the runtime had withheld.

## Changes

- Conversation reads return actionable validation feedback to the current model turn. Terminal failures preserve deliberate persistence detail. A direct failure-inspection tool exposes retained error, model and proposed calls without dumping full prompts or images.
- The same read tools serve ordinary interpretation and task follow-through. Post-task answers can retrieve a missing fact. Concrete unfinished original work can request a fenced, linked continuation. Ordinary answers still use one model call.
- Task completion reconciles pending owner input atomically. A successful finish receipt goes through this check before another context exposure, preventing an unnecessary inference loop when newer input arrives during completion.
- Task questions participate in the durable alert ledger and unread count. The older parallel snapshot-notification path was removed from the desktop to avoid duplicate notifications and preference bypass.
- Image inspection defaults to the task's route and exposes alternative charging and price evidence. Its separate native session is released afterward, preserving the parent's pending tool continuation.
- Screen navigation includes scrolling and explicit navigation keys. Ada can target its own installed window using normal Windows foreground focus and verified executable identity.
- Recent local conversation messages can be previewed, read directly or imported in pages. Imports preserve speaker and origin, skip unchanged content, revise edited messages under stable identities and recognize T3/Codex overlap where available.
- Desktop snapshots, conversation history and new client events exclude internal inference requests. The durable handling record still retains those requests for recovery. A test uses a 500,000-character receipt to check both properties and prevent repeated transcript copies in the client event log.
- Image viewers fit the verified image dimensions when opening. Landscape images no longer leave a large empty area above the footer. Portrait images fit the display, and refreshing preserves manual window resizing.

## Reference mechanisms

The local Codex source in `artifacts/reference-codex` checks both tool follow-up and pending owner input in `codex-rs/core/src/session/turn.rs`. Its regular task loop checks pending input again before returning. Ada now applies the same useful pending-input principle at its own durable completion boundary.

The local T3 source in `artifacts/t3code-reference` provides explicit scroll and keyboard actions in its preview toolkit. Ada previously exposed only desktop click and type. The new actions extend Ada's existing observed-window adapter rather than bypassing it through shell input injection.

T3's saved projection tables and Codex's current `state_5.sqlite` plus paginated `thread_history_1.sqlite` were inspected read-only. All nineteen recent Codex threads in the inspected installation used paginated history. The importer never starts either client or reads authentication files.

## Verification and limits

Focused fake-model and disposable-database tests cover read recovery and retained diagnostics, question alerts, default vision routing, native session isolation, navigation validation, pending-input completion, durable follow-through receipts and source import identity. Native C# compilation checks the desktop adapter. UI fixtures cover actual settings controls separately from provider availability.

Message import excludes execution traces, hidden reasoning and image bytes. It is not a full export of either harness. Database formats are those inspected in this installation; incompatible formats return a readable error. Optional T3 alias lookup cannot prevent an otherwise valid Codex import. Source ingestion makes no model call, although normal configured indexing and later memory review can use their own routes.

No local model was loaded or started for this work. Passing protocol tests does not prove actual speaker output, Windows toast visibility, model answer quality or every external application's behavior. Those remain distinct from the checked runtime contracts.
