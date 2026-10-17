# Invalid task links caused a second interpretation loop

The live check after installing 0.11.8 found a pending owner choice still retrying. Source and knowledge validation passed. Its proposed new task listed completed and stopped tasks in `coordinateWith`, which accepts only active owner root work.

The eligibility guard correctly rejected those links, but classified the rejection as a concurrent-state conflict. Conversation discarded the proposal, rebuilt context and tried again without giving the model the actual refusal. The model repeatedly proposed the same invalid relationship. Attempt counts included retrieval and projection changes as well as model calls, so they are not an inference count.

Version 0.11.9 classifies an ineligible coordination target as invalid input. The existing bounded semantic-repair path supplies the actual refusal to the model. The conversation prompt explicitly excludes inactive tasks from coordination links and permits reading retained evidence separately. Real revision races still use conflict recovery.

No link to inactive work is accepted, and no old task is resumed. The change does not select or implement a receipt icon. It repairs the handling of a selection the owner already sent to Ada.

The regression uses the real interpreter, SQLite storage and a fake model. Its first proposal cites a completed or stopped peer. The second call requires actionable refusal feedback and omits that link. The old code failed both cases. The correction commits one new requested fixture task in two calls while preserving the old peer's status and revision.
