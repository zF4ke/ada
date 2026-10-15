# Schema and validation boundaries

The applied schema is defined by [migration files](../../apps/server/src/migration.sql) and the [current storage schema identity](../../packages/protocol/src/storage-schema.ts). The separate [schema.sql](schema.sql) is an executable design artifact, not an applied migration.

## Database constraints

Stable record identities and immutable kinds share revision infrastructure. Composite references keep revisions attached to the correct record. Deferred constraints allow related identities and revisions to commit together.

Exact evidence references and navigational references have different meanings. Historical citations remain attached to their cited revision. Current eligibility also checks deletion, validity, current pointers and inaccessible evidence.

## Application validation

Some invariants need transactions and typed validators beyond SQL constraints.

- A command identity cannot accept different content on retry.
- Conversation consequences, task changes and their event commit atomically.
- A task claim must still match current intent, revision and worker generation.
- Parent and dependency cycles are rejected.
- Source quotes match exact text offsets and cannot invent owner origin.
- Resource claims remain held until cleanup or reconciliation proves release.

Shape and reference integrity do not prove that a model understood a source or satisfied a task. Those require behavioral checks.

## Derived and deleted data

FTS and vectors are generation-specific derivatives. Vector shape, finite values and current input hashes are validated before storage. Search results are checked against canonical eligibility even when a projection lags.

Erasure removes dependent retained content and managed bytes while keeping the minimal markers required to prevent resurrection. Backups remain separate retained copies. Restoration reconciles later input, Stop intent, deletion and external-effect history before scheduling.

Schema changes need a declared compatibility and preservation check. An old continuation is not silently reinterpreted under a different contract. See [persistence](contracts-and-persistence.md) and [recovery](../guide/recovery.md).
