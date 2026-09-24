# Windows storage runtime and semantic search selection

Research for [Select Windows storage runtime and semantic index](https://github.com/zF4ke/ada/issues/15), investigated 2026-09-24. This resolves the implementation choice left open in [module contracts and persistence](../architecture/contracts-and-persistence.md). A bounded compatibility probe ran on the owner's Windows x64 machine. Ada itself is not implemented and its recovery, retrieval quality, and corpus-scale performance remain untested.

## Decision

Use Node.js 24.21.0 LTS as the initial separately packaged server runtime, `better-sqlite3` 13.0.3 for canonical SQLite access, and `sqlite-vec` 0.1.9 for exact semantic distance calculations. Pin these versions in the first lockfile and release manifest, then upgrade intentionally with compatibility checks. SQLite FTS5 supplies lexical search. Relational tables supply identities, revisions, graph relationships, provenance, and task state.

Use ordinary relational embedding rows and `vec_distance_cosine` over the complete eligible set. Apply exact relational eligibility before top-k selection. Do not initially add a `vec0` virtual table or an approximate nearest-neighbor service. This chooses exact results within the eligible embedding space; it makes no claim that the embedding model understands the task correctly. The implementation must measure whether this method meets the intended corpus and latency requirements before declaring the design adequate.

One persistence worker owns the canonical write connection. Read workers open their own read-only connections for potentially long retrieval. The server coordinator exchanges typed commands and results with these workers. It remains responsible for command ordering and action admission. The desktop renderer and Electron main process do not open the database. This keeps synchronous search and SQLite lock waits away from window animation and server dispatch.

These are Ada-specific engineering choices. They preserve the agreed behavioral requirements, including strong memory, rather than defining a reduced memory milestone.

## Evidence and alternatives

Node's official release page identifies 24.21.0 as LTS and provides Windows distributions. The installed runtime reported Windows x64 and Node 24.21.0. Bundle a fixed runtime rather than depending on whichever `node.exe` happens to be on the owner's PATH. [Node release](https://nodejs.org/en/blog/release/v24.21.0)

`better-sqlite3` 13.0.3 requires Node 22 or newer. Its package declares Windows x64 and ARM64 entry points and includes prebuilds. The actual npm package installed and loaded successfully on this Windows x64 host with install scripts disabled. Do not infer a missing binary from the lack of separate GitHub release assets. Version 13 distributes binaries in the package. Windows ARM64 is outside this probe and Ada's current target. [Versioned package manifest](https://github.com/WiseLibs/better-sqlite3/blob/v13.0.3/package.json), [release](https://github.com/WiseLibs/better-sqlite3/releases/tag/v13.0.3)

The binding supports synchronous transaction callbacks, rollback on exceptions, immediate transactions, and an asynchronous online backup API. Never put an async callback inside its transaction helper. Its worker documentation demonstrates connections owned within workers. [Versioned API](https://github.com/WiseLibs/better-sqlite3/blob/v13.0.3/docs/api.md), [worker guidance](https://github.com/WiseLibs/better-sqlite3/blob/v13.0.3/docs/threads.md)

`node:sqlite` is a credible fallback. The Node 24.21.0 documentation labels it release candidate and documents synchronous connections, extension loading, and backup support. Its SQLite engine also reported 3.53.4 locally. Prefer the selected binding's transaction wrapper and independently versioned SQLite package for this design. This is a packaging/API judgment, not evidence that Node's binding corrupts data. [Versioned Node SQLite API](https://github.com/nodejs/node/blob/v24.21.0/doc/api/sqlite.md)

`sqlite-vec` 0.1.9 is the current stable release inspected. It publishes a Windows x64 extension. The release fixes a deletion problem involving long text metadata in `vec0`; don't choose older examples' versions by accident. The live documentation may describe a newer alpha, so the versioned documentation controls this selection. [Release and Windows artifact](https://github.com/asg017/sqlite-vec/releases/tag/v0.1.9), [versioned KNN documentation](https://github.com/asg017/sqlite-vec/blob/v0.1.9/site/features/knn.md)

The extension documents both `vec0` and scalar-function search over normal tables. Normal tables allow Ada's canonical scope, revision, deletion, and application-state eligibility joins to participate directly. `vec0` is a later optimization if measured demand and equivalent filtering justify it. Filtering only after choosing the global top-k is inadequate: forbidden or stale rows could occupy all of those slots while eligible matches remain unseen. [Versioned search methods](https://github.com/asg017/sqlite-vec/blob/v0.1.9/site/features/knn.md), [versioned vec0 filters](https://github.com/asg017/sqlite-vec/blob/v0.1.9/site/features/vec0.md)

## Storage configuration and packaging

The tested binding loaded SQLite 3.53.4, which is beyond the 3.51.3 WAL-reset fix. At process startup record `sqlite_version()`, `sqlite_source_id()`, compile options, and extension version. Reject an unexpected engine or extension rather than silently assuming package metadata describes the loaded binaries. The selected engine avoids the withdrawn 3.52.0 release. [SQLite WAL-reset explanation](https://sqlite.org/wal.html#walreset), [release history](https://sqlite.org/changes.html)

Apply and read back `journal_mode=WAL`, `synchronous=FULL`, and `foreign_keys=ON`. FULL is intentional for acknowledged input durability. Use short writes and short read snapshots. Do not retain a transaction across a model request, a tool invocation, or user input. Long read snapshots can hold back checkpoint progress. A physical power-loss guarantee also depends on the filesystem and hardware. [WAL behavior](https://sqlite.org/wal.html), [synchronous setting](https://sqlite.org/pragma.html#pragma_synchronous)

Put active state under a dedicated local application directory such as `%LOCALAPPDATA%/Ada`, outside the OneDrive repository. The server is the only application allowed to mutate it. Keep immutable asset files beside the database and reconcile their referenced set when making restore points. Use SQLite's backup API for a consistent database copy; copying only the live `.db` is not a valid WAL backup strategy. The resulting backup must be reopened and checked before the restore record is complete. [SQLite backup API](https://sqlite.org/backup.html)

Package server JavaScript, worker entry files, Node runtime, native binding, and extension DLL as regular files with pinned dependency metadata. Keep native dependencies external to JavaScript bundling and preserve their loader paths. Do not put the server's binary loading behind Electron's renderer bundle or assume an Electron Node ABI. Development launches the server as a separate Node process. A desktop installer can later carry this directory and supervise that same process without moving persistence into Electron.

Load only the packaged extension through the storage adapter. Models, toolkit clients, and arbitrary SQL inputs cannot choose DLL paths. Extension absence is a capability failure with a recorded recovery path, not permission to claim lexical-only results are complete semantic retrieval. Packaging remains to be verified from an installed build, including a path containing spaces and non-ASCII characters.

## Semantic query contract

Each embedding row names its exact source revision or span, input digest, generation, embedding model/configuration, dimension count, and float32 data. Different embedding spaces are never mixed. Rows remain rebuildable derived data. Prefer ordinary `BLOB` and length checks in strict tables; do not make basic canonical-table validity depend on a loadable extension being present. Validate dimension count, finite elements, and nonzero norm before indexing and querying.

Compute candidates within the selected generation using exact cosine distance, eligible revisions, and applicable restrictions. For a reader application, a known reading-progress bound participates in eligibility before ranking. Apply deletion and current revision checks in that same consistent read, retain its memory watermark, and revalidate before admitting an activation. Distance ties use stable revision identity. If no eligible embeddings exist, report coverage and use other retrieval paths while enrichment proceeds.

An SQL outline is `SELECT revision_id, vec_distance_cosine(embedding, :query) AS distance FROM eligible_embeddings WHERE generation_id = :generation ORDER BY distance, revision_id LIMIT :k`. `eligible_embeddings` denotes the relational eligibility query, not a mandatory persisted view. Its inputs and semantics belong to Knowledge; the storage adapter cannot infer them from a vector score.

An exact scan has cost proportional to eligible embeddings times dimensions. No measured throughput or acceptable upper corpus bound follows from this report. It provides a correctness reference for evaluating future index optimizations and semantic candidate quality.

## Bounded local probe

Installed only under `%TEMP%/ada-storage-probe` with `npm install --ignore-scripts --no-audit --no-fund --save-exact better-sqlite3@13.0.3 sqlite-vec@0.1.9`. No dependency or application file was added to Ada. The probe script and disposable databases remain there for inspection.

The probe returned Node `v24.21.0`, platform `win32`, architecture `x64`, SQLite `3.53.4`, extension `v0.1.9`, WAL mode, synchronous value `2`, and foreign-key value `1`.

It passed extension loading, an FTS5 match, foreign-key rejection, rollback of a thrown transaction, an online backup, and reopening that backup with `integrity_check = ok`. For a three-row cosine case, the closest row was marked ineligible. The query returned the next two eligible rows in expected order, distances approximately `0.00611625` and `1`. These are compatibility and query-shape checks, not a benchmark, a crash simulation, or evidence of good memory behavior.

## Fallback and completion gates

- If the selected binding has a reproducible packaging/API defect, substitute pinned Node 24.21.0 `node:sqlite` behind the same private persistence contract. Re-run transaction, migration, backup, extension, and fault tests. Do not change both the binding and schema to work around one failure without isolating it.
- If the extension cannot load, retain the stored embeddings and use an exact float32 cosine implementation in a search worker as the compatibility fallback. Compare it against known vectors and extension outputs before relying on it. It must apply identical eligibility, dimension, finite-value, and tie rules. This fallback is specified, not implemented or measured.
- If exact scans miss the agreed latency envelope at realistic corpus sizes, benchmark `vec0` against the exact reference. Adopt it only for queries whose eligibility is equivalent, with a fallback for unsupported predicates. An approximate index needs separate filtered recall evidence and must not silently replace the exact reference.
- Before accepting the storage implementation, run real schema migrations, cross-record correction atomicity, restart/stop races, failed writes, busy locks, backup interruption, asset consistency, deletion propagation, and restore preservation of later stop/deletion/effect facts. Exercise reader/writer concurrency and confirm that pending long searches do not block owner control handling.
- Measure corpus sizes and dimensions expected from initial imports and long-term use, including selective filters and multiple read workers. The tiny probe is insufficient to set those limits. Record timing, peak memory, WAL growth, retrieval coverage, and equivalence to exact eligible ranking.

This selection closes the package/runtime research question. It does not close those implementation and behavioral validation gates.
