# Schema contract and validation boundaries

[schema.sql](schema.sql) is an executable planning artifact. It is not an applied migration or application implementation. [verify-schema.mjs](verify-schema.mjs) runs focused integrity checks against local Node SQLite in memory; repeat them on the selected application binding during implementation.

## Meaning and constraints

Stable knowledge identities and immutable typed kinds share revision infrastructure. The current revision pointer is constrained to a revision of that same record through a deferred composite foreign key. Allocate both IDs before insertion, insert record/revision in one transaction, and commit only after both exist. Source, statement, relation, and experience still have separate validators and semantics.

Revision `status` is a recorded assertion at that revision, not the sole current-state selector. Current eligibility uses the record pointer, deletion state, relevant supersession/qualification links, and question time. Do not mutate an old revision's historical content merely to label a newer one current. A contested old assertion can remain inspectable without being current guidance.

`knowledge_link` stores references with declared roles. Evidential and historical roles require exact revisions; navigational relations may reference stable records. Participants in a relationship are links owned by its revision, so combinations do not require multiplying pairwise causal claims. Interpretations, assets, group membership, experiences, and selected context reuse identities rather than clone knowledge.

Typed content in `payload` and revision attributes follows the kind contracts in [memory policy](memory-policy.md). The initial SQL validates JSON shape only. Implementation validators enforce required fields, kind restrictions, source spans, scope syntax, and origin/authority rules. Raw source text and long derived text belong in deletion-addressable payloads, not casually duplicated across attributes, logs, or delivery messages.

Application transactions enforce invariants that table constraints alone cannot establish:

- Task state, its revision transition, pending deliveries, and accepted command consequences commit together.
- A logical effect key is generated once per intended operation and reused across attempts; it is not regenerated to bypass deduplication.
- Action admission verifies current intent/revision, context review, holds, resources, and adapter capability before persisting an attempt.
- Parent/dependency graphs are acyclic. The SQL self-reference check only rejects immediate self-cycles.
- Sources referenced as owner instructions really originate from an owner command or its faithful interpretation, not imported text. This requires provenance and semantic evaluation.
- Each current source or interpretation has the required evidence and content for its kind. Every observation and experience refers to the actual operation/task it describes.
- Resource release requires verified cessation or reconciliation; timestamps alone do not establish that a worker stopped.

An explicit stop increments task revision and changes intent even when its old operation remains uncertain. A result from the old revision may create an observation but cannot advance that task. The composite activation reference prevents accidentally admitting an operation with another task's activation; current-state checks still belong in the transaction.

## Deletion and restore

Deletion removes content bytes and clears relevant personal attributes, scopes, derivations, cached prompts, index entries, and managed asset copies according to the requested scope. Retain only the minimal content-free identities needed to avoid resurrection and account for already performed actions. Content hashes and fingerprints may themselves reveal sensitive equality information; erase or replace them when the deletion scope requires it. Exact retry deduplication after deletion can return a recorded deleted receipt rather than compare retained plaintext.

Revisions and links may remain as tombstones; they must not retain deleted source text in explanatory metadata. If a derived record combines deleted and retained sources, invalidate it and regenerate from eligible retained evidence, rather than assume its old text is clean. Deletion closure and asset garbage collection are transactional jobs with visible progress and retries.

Snapshot restoration reconciles newer stop/deletion markers, completed/uncertain effect records, and owner inputs before scheduling. The restore record describes a compatible code/data version and asset manifest. Copy a consistent database through the supported backup API; mark the restore record complete only after the referenced assets are verified. Keep active data outside the repository's OneDrive folder.

## Derived indexes and schema evolution

FTS and embedding tables are generation-specific derivatives rather than source authority. Builder metadata records model, dimensions, normalization, chunk policy, input hashes, and coverage. A generation switch is explicit. Candidate revision IDs are checked against canonical state even if an index lags. Changing a memory schema or embedding model does not silently discard original sources.

The concrete artifact includes an ordinary embedding-vector table with a composite foreign key to its index entry, plus an FTS5 virtual table. Validate vector byte length, finite values, and dimensions against the generation before insert. FTS references cannot rely on ordinary foreign keys; the index builder/deletion jobs enforce their integrity and canonical validation rejects stale hits. Clear an affected generation's derived text during deletion/rebuild, including any cached snippets.

Initial migration creates the complete needed record families as their vertical behavior is implemented. Do not create empty abstractions solely because the proposal names them. Use forward migrations with a compatible backup/restore route. Avoid reinterpreting an old unfinished task continuation under a changed schema without an explicit conversion.

## Planning checks performed

On local Node 24.21.0, SQLite 3.53.4 accepted the SQL and passed 14 focused checks: foreign-key activation, deferred record/revision insertion, command identity uniqueness, activation/task revision consistency, logical-effect uniqueness, required exact evidence references, missing-reference rejection, intent validation, immediate self-dependency rejection, transition increments, payload deletion shape, transactional rollback, current-revision ownership, and final integrity/tombstone checks.

Some final checks share one counted case; the script is the precise record. This does not test application scheduling, semantic interpretation, multi-process races, power loss, provider behavior, or actual backup/restore. Those belong in the implementation validation plan.
