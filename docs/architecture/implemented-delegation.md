# Delegation and coordination

Child tasks run through Ada's coordinator, with their own workspace and operation history. They inherit the parent's model by default. Selecting another model is a deliberate execution choice, not an automatic upgrade to the most expensive route.

## Ownership

Child creation, parent ownership, source identity and coordination receipt commit together. Replaying the same receipt cannot create another child. Dependency checks include the parent's obligation to wait for owned work.

`await_child_tasks` records a durable wait. It does not poll a model. A completed child or one needing attention wakes the parent. Paused, failed and stopped work remain distinct from success. Parent Stop propagates to descendants; a sibling message cannot resume owner-paused work.

## Evidence exchange

Family inspection and peer messages are paged. Messages retain sender, recipient and commit order and enter context as peer observations, not owner authority. Their delivery cursors survive compaction.

Delivered child or sibling files are copied only after size and SHA-256 verification. Existing destinations are preserved. Interrupted copying can recover from verified retained references. Consumed peer context and copied artifacts retain source dependencies for deletion.

The parent checks a child's result against its assigned purpose and the owner's request. Delegation is useful parallel work, not a substitute for that review.

Source: [delegation tools](../../apps/server/src/work/delegation.ts), [coordinator](../../apps/server/src/work/coordinator.ts). See [task execution](implemented-work.md).
