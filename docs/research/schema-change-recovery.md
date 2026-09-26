# Schema changes and recovery

Research date: 2026-09-26. This is a proposed implementation, not a claim that schema-changing activation already works.

## Recommendation

Add a database migration runner to the existing package handoff. It transforms the **current** database before either runtime opens it. A package must supply evaluated forward and reverse migrations. Repeat the reverse preservation check against the latest data whenever restoration is requested. Keep the compatible-schema path unchanged.

Do not replace `ada.sqlite` with the activation checkpoint. That loses later inputs and can resurrect deleted knowledge, undo Stops, or repeat external actions. [ADR 0001](../adr/0001-local-runtime-and-revisioned-state.md) already requires restoration to preserve this history. This proposal extends that commitment to incompatible schemas and does not require a new event-sourced architecture.

Some schema changes have no lossless downgrade. Reject those reversals without modifying current data. A successful roundtrip on yesterday's database cannot prove that today's new-schema values fit the old schema.

## Existing implementation

- [`ConversationStore`](../../apps/server/src/store.ts) opens SQLite, loads sqlite-vec, and applies startup migrations through schema 14. It rejects higher versions. It also initializes stores and conversation state. A migration runner must open raw SQLite without constructing this class.
- [`EngineHost`](../../apps/server/src/self-change/engine-host.ts) suspends work, makes a checkpoint, and currently rejects mismatched package and database schemas. Keep that rejection until a verified migration plan is present.
- [`EngineHandoffWorker`](../../apps/server/src/self-change/engine-handoff.ts) waits for the current coordinator to release ownership, starts a suspended candidate, and can restart the previous package. Its recovery path must gain a database preparation step before starting the previous runtime.
- [`EngineState`](../../apps/server/src/self-change/engine-state.ts) retains handoff identity outside SQLite. Its JSON publication cannot commit atomically with a SQLite transaction. A receipt in the same SQLite transaction as the migration must resolve that gap.
- [`Checkpoints`](../../apps/server/src/checkpoints.ts) already uses SQLite backup and verifies referenced assets. Its schema range is currently 11 through 14. [`CheckpointRestoration`](../../apps/server/src/restore.ts) restores interpretations while retaining later evidence and effect history. Neither is a general schema downgrade.

## SQLite guarantees and constraints

Use one synchronous transaction for schema changes, transformed rows, migration receipt, and `user_version`. `BEGIN IMMEDIATE` obtains the write transaction before reading its inputs. SQLite permits one writer. In WAL mode, `EXCLUSIVE` does not exclude readers more strongly than `IMMEDIATE`; Ada still needs its coordinator ownership lock. On SQL errors, explicitly roll back if the transaction remains active. [SQLite transactions](https://www.sqlite.org/lang_transaction.html)

SQLite's commit machinery provides all-or-nothing database transactions under its documented filesystem assumptions. It does not atomically publish Ada's JSON files or undo external tool effects. Keep normal journaling and durable synchronization enabled. Test crash recovery on the packaged storage engine rather than treating successful file renames as proof of power-loss safety. [SQLite atomic commit](https://www.sqlite.org/atomiccommit.html)

`better-sqlite3` transaction callbacks are synchronous. An async callback returns at its first `await`, ending the transaction too early. Do asynchronous snapshot preparation outside the transaction, then run the database mutation and checks synchronously. Do not mix its managed transaction callback with raw transaction-control statements. [better-sqlite3 API](https://github.com/WiseLibs/better-sqlite3/blob/master/docs/api.md#transactionfunction---function)

Run both `integrity_check` and `foreign_key_check`; the former does not check foreign-key violations. Changing `foreign_keys` inside a transaction has no effect. Treat `user_version` as an application-controlled version marker, not proof that the schema is correct. Also check the declared schema identity and a retained migration receipt. [SQLite PRAGMAs](https://www.sqlite.org/pragma.html)

For table rebuilds, follow SQLite's create-copy-drop-rename procedure and recreate affected indexes, triggers, and views. Do not begin by renaming the old table, which can alter dependent references. Keep the procedure transactional. Any temporary disabling of foreign-key enforcement must happen before the transaction, followed by a full foreign-key check before commit. Avoid `writable_schema`. [SQLite table changes](https://sqlite.org/lang_altertable.html#making_other_kinds_of_table_schema_changes)

Use SQLite backup for evaluation copies. A database in WAL mode can have committed data outside its main file. Copying only `ada.sqlite` is not an adequate snapshot while a connection is active. [SQLite backup API](https://www.sqlite.org/backup.html), [SQLite WAL](https://www.sqlite.org/wal.html)

## Minimal package contract

Keep the contract beside the complete package manifest. Seal the migration files, runner, native dependencies, and evidence with the package's existing hashes.

| Field | Purpose |
| --- | --- |
| Migration identity and content hash | Bind execution and receipts to exactly evaluated code. |
| Source and target schema versions and identities | Refuse application to the wrong database structure. |
| Forward and reverse entry | Transform in both directions using the retained package's compatible SQLite runner. |
| Preservation format version | Identify the independent state comparison the host requires. |
| Evaluation identity and snapshot identity | Link the package to observed forward, reverse, and runtime tests. |

A runner receives an explicit database path, direction, handoff identity, and expected source schema. It does not start the server, execute tasks, download assets, or make model calls. Use the package's Node and SQLite bindings so the original installed worker does not need to load newer native modules.

Migration code is evaluated application code. Running it in another process is process separation, not a security sandbox. Do not claim that a regular expression over SQL confines arbitrary code. For the initial implementation, accept reviewed deterministic migration modules with no external effects and enforce the transaction contract in the runner. Unexpected transaction closure, schema mismatch, missing receipt, or failed verification rejects the result. Isolation and qualification remain essential because arbitrary JavaScript cannot be made trustworthy by an interface type.

## Qualification and preservation evidence

Evaluate on a verified temporary snapshot with matching asset references. Never point the candidate evaluation process at the owner's live directory. Save evidence that includes exact package and migration hashes, schema identities, snapshot identity, comparison results, and actual storage-engine versions.

1. Capture a canonical logical inventory of the source database. Preserve SQLite value types, BLOB bytes, integer precision, duplicate rows, and deterministic row order. Do not hash raw database bytes, which can change after equivalent writes. Include all authoritative tables by default. Exclusions for derived indexes and runner receipts must be explicit and narrow.
2. Apply forward migration. Verify structural integrity and protected behavioral state. Start the candidate suspended against the migrated copy and run its persistence checks.
3. Apply reverse migration on another copy of that result. Compare authoritative schema and values with the original inventory. Run the previous runtime against it without permitting tools or rescheduling.
4. In the candidate copy, add realistic later inputs, task changes, Stops, deletion markers, external-action observations, toolkit events, and new-schema values. Reverse it, then apply forward again. The resulting authoritative state must equal this later candidate state. Also test the previous runtime's behavior on the reversed data.

Roundtrip equality alone is insufficient. A migration could reversibly invert a Stop into Run and invert it back during verification. The old runtime must observe the correct state during the intermediate representation. Keep independent assertions for input identity and content, task intent, control holds, deletion reachability, operation identity and observations, and toolkit receipts. These checks should not all be supplied by the candidate being evaluated.

The first general implementation can preserve existing authoritative tables byte-for-byte at the logical value level and permit new tables or derived-index changes. It must label that supported boundary accurately. Changes to protected table layouts require an explicit versioned projection and tests on both runtimes. A narrow, enforced boundary is preferable to claiming support for arbitrary data-model redesign.

Relevant current tables include `input_command`, `payload`, `knowledge_record`, `knowledge_revision`, `memory_change`, `task`, `task_command`, `task_transition`, `control_hold`, `operation`, `operation_attempt`, `operation_observation`, `knowledge_erasure`, `erased_source_identity`, `erased_task`, and the toolkit tables. Protect their complete dependent records, not just row counts. Retain model-attempt cost records and asset identities as well.

## Activation and interrupted recovery

The migration runner must hold the **same coordinator ownership lock** used by runtime startup while it accesses live SQLite. The handoff worker's separate lock alone is insufficient. Release coordinator ownership only after closing the database. Normal startup already joins an unfinished handoff; keep that rule so no candidate starts during migration.

1. The existing server authorizes the change, stops new work, drains workers, and closes SQLite. Retain the recovery checkpoint and package references.
2. The worker records migration intent outside SQLite, including direction and exact migration identity. The runner obtains coordinator ownership and opens raw SQLite.
3. Make a fresh snapshot of the closed, current state and rerun the applicable preservation roundtrip. This includes writes accepted after initial package evaluation. Retain enough evidence to identify the state checked.
4. In one live SQLite transaction, assert the source identity, apply the migration, check protected state and integrity, set the target version, and insert a receipt keyed by handoff, migration, and direction. Commit once. Keep the receipt table's format stable across these migrations.
5. Close SQLite and release coordinator ownership. Publish the external phase. Start the target suspended and use the existing readiness protocol.
6. On restart after interruption, inspect the SQLite receipt and schema using the runner before launching either runtime. Matching committed receipt means do not repeat the mutation. Source schema without a committed receipt means SQLite rolled back or migration never committed. Any inconsistent combination requires recovery and must not guess which runtime can open it.

A separate receipt-table bootstrap, if needed on schema 14, must be idempotent and must not claim a migration completed. The actual direction receipt and version change belong to the migration transaction. Keep bookkeeping tables outside application roundtrip comparisons but validate them separately.

If candidate startup fails after a successful forward migration, reverse the current database before starting the old runtime. If the candidate has already resumed or ran for days, the same rule applies to all later data. Never invoke the old `ConversationStore` first and hope its startup migrations repair the mismatch.

The handoff needs a distinction between candidate failure and failed database recovery. If reverse migration fails, retain current selection and data with a visible recovery-required result. Resume the current package only if it is known healthy and its schema still matches. Otherwise remain stopped with a recoverable record. Do not start the incompatible previous package, delete the live database, or loop through replacements.

## Lossy downgrades

Adding a column with a default may reverse safely until the new runtime writes distinct values. Dropping that column then loses data. The fresh reverse-forward check must catch this and refuse restoration.

Migration-specific preservation in an auxiliary table can support some downgrades, but it is not automatically safe. The old runtime might delete the corresponding record while the auxiliary copy survives, then a later upgrade could resurrect it. Any retained representation needs deletion handling, identity checks, and reconciliation tests while the old runtime is active. Do not silently add a generic archive of all dropped data.

Failing a lossy reverse is an honest capability boundary. Ada can develop another preserving migration or repair the current package. It cannot promise arbitrary backward representation of future data without defining what that data means in the previous runtime.

## Implementation seams and tests

Add `SchemaMigrations` for qualification, canonical comparisons, and retained plan identity. Add a standalone `schema-worker` for raw SQLite execution. Keep handoff orchestration in `EngineHandoffWorker`; it calls database preparation before either side starts. Extend `EngineHandoff` with migration intent and result references. Keep existing compatible module switching schema-strict.

Remove hard-coded schema ceilings in checkpoint verification only when the replacement verifier understands that checkpoint's tables and assets. A larger accepted integer range alone is not compatibility. Preserve the older verified package and its runner for reading older checkpoint formats.

Required focused tests:

- Actual populated schema 14 snapshot through forward, candidate startup, reverse, and previous startup.
- Later input, Stop, deletion, external observation, and toolkit event survive explicit restoration.
- New-column values make a lossy reverse fail without changing current schema or rows.
- A reversible but behaviorally wrong Stop transformation fails the intermediate behavioral assertion.
- Worker termination before mutation, mid-transaction, after commit before JSON publication, and during reverse. Resume without double application.
- SQL error, disk-full or write failure, malformed SQL, missing native extension, failed integrity, wrong schema identity, and modified migration hash.
- Candidate fails after forward commit; old runtime opens only after successful reverse. Reverse failure leaves both data and recovery evidence intact.
- Two launchers compete during migration; neither opens a second coordinator database connection.
- Managed assets and deletion jobs remain consistent. Migration cannot pretend a database transaction reverses an external effect.

Use temporary data and disposable complete packages for every test. These checks require no action against the owner's running Ada.


## Implementation evidence, 26 September 2026

`SchemaMigrations` now evaluates a fresh SQLite backup, compares protected row values after each direction, checks exact schema identities, and commits a migration receipt with the schema version. Receipt schema and prior receipts cannot change through migration SQL. Repeated execution validates the committed receipt against the current schema. Recovery accepts an unchanged database only when its schema hash matches the evaluated identity.

The complete-package host retains qualification hashes and invokes the higher package's runner. That runner starts both packaged runtimes suspended against separate copies of the migrated and restored database before live mutation. These probes skip Codex account discovery. Live migration runs under the same coordinator ownership lock used by normal startup. Compatible module adoption remains schema-strict.

Verification completed against disposable packages and databases:

- Nine focused schema/handoff tests passed, including lossy reverse, reversible corruption, bookkeeping triggers, SQL rollback, wrong schema identity, failed runtime probe, repeat receipts, and interrupted coordinator handoff.
- `test-engine-package --schema` passed forward migration, original-shortcut cold start, a real later input, and explicit reverse migration.
- `test-engine-package --schema --desktop` passed the same sequence with an open Electron desktop participating in readiness.
- The fixture uses an additive schema 14 to 15 change and separate executables with the same Node/Electron versions. Only the fixture's compiled schema guards are adjusted. Production schema ceilings remain unchanged.

This is not evidence of arbitrary schema redesign, cross-version Node/Electron compatibility, hardware power loss, or all task/Stop semantics under every migration. Startup probes establish startup/storage compatibility, not task correctness or complete asset availability. Dedicated recovery and behavior tests retain those responsibilities. A migration that cannot preserve the current data is refused; restoring an older snapshot is not used as a substitute.
