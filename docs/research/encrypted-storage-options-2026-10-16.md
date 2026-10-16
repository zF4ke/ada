# Encrypted storage options

Investigated 2026-10-16 using public primary documentation, package metadata and source, followed by disposable Windows runtime and application tests. The source candidate now implements the selected storage and recovery design. Installed Ada 0.9.5 remains running with its existing unencrypted storage; no live storage migration or replacement has occurred. The [audit](ada-data-protection-audit-2026-10-16.md) separates that installed state from candidate coverage.

## Selected source candidate

The candidate pins `better-sqlite3-multiple-ciphers@13.0.3` through the existing `better-sqlite3` import name and selects SQLCipher mode explicitly. Each PC keeps an independent local key wrapped by Windows CurrentUser DPAPI for automatic startup. Managed assets use separate authenticated file encryption, and a master password wraps the local root key for recovery. Paired-server knowledge sync retains independent keys. A portable-backup product feature is outside scope.

This protects copied files and offline data. It does not isolate Ada's unlocked database from arbitrary programs running as the same Windows user. An agent shell with that user's unrestricted rights can invoke DPAPI, read the running application's accessible data or call an inadequately protected local API. Enforcing an agent boundary requires restricted process identity/access, constrained tools and API authorization as well as encryption. This is a design conclusion from DPAPI's documented user boundary. [Microsoft DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata)

## Binding choices

| Candidate | Verified facts | Decision for Ada |
| --- | --- | --- |
| SQLite3MultipleCiphers through `better-sqlite3-multiple-ciphers` | Stable 13.0.3 includes better-sqlite3 13.0.3, SQLite 3.53.4 and SQLite3MC 2.4.0. Release declares bundled Windows x64/arm64 Node-API binaries and Node >=22 support. [Release](https://github.com/m4heshd/better-sqlite3-multiple-ciphers/releases/tag/v13.0.3) | Best first candidate. Matches Ada's binding/SQLite versions and avoids requiring a compiler on each PC. Pin stable, not current beta. |
| Zetetic SQLCipher | Page encryption, per-page authentication and encrypted rollback/WAL page content are documented. `PRAGMA key` must precede database reads. Native compilation needs a SQLCipher-enabled SQLite, not stock SQLite with an extra PRAGMA. [Design](https://www.zetetic.net/sqlcipher/design/), [API](https://www.zetetic.net/sqlcipher/sqlcipher-api/) | Sound engine option, but a verified Windows Node24 binding/package pipeline remains necessary. SQLCipher-compatible mode in SQLite3MC is a separate implementation, not a Zetetic support contract. |
| `@journeyapps/sqlcipher@6.0.0` | Current package is asynchronous and source-build-only for macOS/Linux. Windows is explicitly unsupported. [Repository](https://github.com/journeyapps/node-sqlcipher), [Package](https://github.com/journeyapps/node-sqlcipher/blob/master/package.json) | Reject as the Windows route. It also changes Ada's synchronous persistence API. |
| Signal and Tutao better-sqlite3 forks | Inspected package files identify Signal 9.0.13 and Tutao 8.7.1-1, rather than Ada's 13.0.3 baseline. No inspected source establishes a supported bundled Node24 Windows artifact for Ada. [Signal package](https://github.com/signalapp/better-sqlite3/blob/master/package.json), [Tutao package](https://github.com/tutao/better-sqlite3-sqlcipher/blob/better-sqlcipher/package.json) | Reference implementations, not the lowest-friction dependency choice. |
| SQLite SEE | SQLite's own licensed engine replacement requires recompilation and restricts source redistribution. [SEE documentation](https://sqlite.org/see/doc/release/www/readme.wiki) | Possible custom build, with added packaging and licensing work. No advantage established over the matching prebuilt candidate. |

Registry metadata confirms latest stable `13.0.3`, beta `13.0.4-beta.0`, and stable git head `227825029b1bbf80917d5a26a37ac9c00bf5e0d3`. [Registry metadata](https://registry.npmjs.org/better-sqlite3-multiple-ciphers/13.0.3)

## APIs and sqlite-vec

The stable fork retains synchronous prepare/transaction/backup/loadExtension APIs and adds `db.key(Buffer)` and `db.rekey(Buffer)`. Prefer the Buffer methods so key text never appears in SQL tracing. A successful key call does not prove the key works; query schema before proceeding. Configure a fixed cipher profile before keying and before any schema/WAL operation. [Pinned wrappers](https://github.com/m4heshd/better-sqlite3-multiple-ciphers/blob/227825029b1bbf80917d5a26a37ac9c00bf5e0d3/lib/methods/wrappers.js), [Pinned constructor](https://github.com/m4heshd/better-sqlite3-multiple-ciphers/blob/227825029b1bbf80917d5a26a37ac9c00bf5e0d3/lib/database.js), [Cipher configuration](https://utelle.github.io/SQLite3MultipleCiphers/docs/configuration/config_sql_pragmas/)

Choose and record an authenticated cipher profile explicitly. SQLite3MC documents ChaCha20-Poly1305 and SQLCipher AES-256 profiles. Do not depend on a future library default or turn off authentication checks. Binary-key Buffer input may still undergo the cipher's derivation; do not equate it with a documented raw-key format without testing. [ChaCha20 profile](https://utelle.github.io/SQLite3MultipleCiphers/docs/ciphers/cipher_chacha20/), [SQLCipher profile](https://utelle.github.io/SQLite3MultipleCiphers/docs/ciphers/cipher_sqlcipher/)

Ada's original dependency baseline is Node 24.21.0, better-sqlite3 13.0.3 and sqlite-vec 0.1.9. `sqlite-vec.load(db)` delegates to `db.loadExtension(path)`, and the encrypted fork supplies that method. The current sqlite-vec package supports Windows x64, so the cipher binding's Windows arm64 binary alone does not make Ada arm64-ready. [sqlite-vec JavaScript documentation](https://alexgarcia.xyz/sqlite-vec/js.html), [Installed loader](../../node_modules/sqlite-vec/index.mjs), [Ada dependencies](../../apps/server/package.json)

### Disposable runtime probe

The implementing agent reported these measured results on 2026-10-16. The probe installed pinned `better-sqlite3-multiple-ciphers@13.0.3` and `sqlite-vec@0.1.9` under a temporary prefix and created disposable data only. Runtime was Windows x64, Node `v24.21.0`, SQLite `3.53.4`.

- A SQLCipher cipher configuration followed by `db.key(random32ByteBuffer)` opened the fixture, supported FTS5, and ran an actual `vec0` nearest-neighbor query.
- Scanning the database and WAL did not find the fixture sentinel or a plaintext SQLite header. A wrong key failed to open the database.
- `VACUUM INTO` inherited encryption in the tested configuration. The output reopened with the same key and lacked the fixture sentinel in its file bytes.

Exact opening/copy operations reported by the probe:

```js
const key = randomBytes(32);
const db = new Database(path);
db.pragma("cipher='sqlcipher'");
db.key(key);
db.pragma('journal_mode=WAL');
vector.load(db);
// After fixture writes:
db.prepare('VACUUM INTO ?').run(copyPath);
const copy = new Database(copyPath, { readonly: true });
copy.pragma("cipher='sqlcipher'");
copy.key(key);
```

The fixture created `fts5(text)` and `vec0(embedding float[3])`, inserted row ID `1n` with `Float32Array([1, 2, 3])`, and queried `embedding MATCH ? AND k=1`. The copied database's count matched. The sentinel was `private-encryption-sentinel`. The key was neither printed nor persisted by the probe.

This initial probe established a working native/vector/copy combination. It did not by itself qualify application migration or recovery. The repeatable application tests below now extend that evidence. Byte scanning detects a known leak; it is not a cryptographic proof or certification of every cipher profile.

Packaging must retain the selected Windows native binary and package loader files, update dependency receipts/hashes and exclude foreign-platform prebuilds. Ada's build externalizes `better-sqlite3`, and package/setup scripts explicitly copy and probe that name. An npm alias can limit import churn, but checks must verify the encrypted package identity and capability instead of accepting the same version number as stock SQLite. [Build](../../scripts/build.mjs), [Packaging](../../scripts/package.mjs), [Dependency validation](../../scripts/install-dependencies.mjs)

## Backups are the main trap

The pinned fork's backup code opens an unkeyed destination then invokes SQLite's backup API. It does not configure the target cipher. The maintainer explicitly warns against assuming `.backup()` creates an encrypted copy and recommends configuring the target scheme or using cipher-aware `VACUUM INTO`. Treat existing `.backup()`, serialization, snapshot, schema-probe and export paths as unqualified until tested. An encrypted primary file alone is insufficient. [Pinned backup implementation](https://github.com/m4heshd/better-sqlite3-multiple-ciphers/blob/227825029b1bbf80917d5a26a37ac9c00bf5e0d3/src/objects/backup.cpp), [Maintainer explanation](https://github.com/m4heshd/better-sqlite3-multiple-ciphers/issues/46)

The candidate centralizes keyed opening and uses cipher-aware `VACUUM INTO` for protected database copies. It verifies the destination key and reopening path instead of relying on the binding's `.backup()`. SQLite3MC also supports cipher/key URI parameters, but including secrets in filenames or SQL introduces logging concerns. A new plaintext backup followed by encryption is not the normal protected-copy workflow. Such plaintext could survive interruption or be copied before encryption. [Copy implementation](../../apps/server/src/security/database.ts), [URI configuration](https://utelle.github.io/SQLite3MultipleCiphers/docs/configuration/config_uri/)

Master-password recovery is implemented in the candidate using Node24 asynchronous scrypt with fixed bounded parameters and AES-GCM. The versioned envelope contains a random salt, nonce, wrapped root key and authentication tag; its metadata is authenticated. Password change replaces that wrapper without rewriting stored content. Wrong-password and tampered-envelope tests reject recovery, and native desktop tests preserve the existing draft and data on a failed password attempt. This is same-host fixture evidence, not a cross-machine recovery qualification. [Recovery implementation](../../packages/security/src/recovery.ts), [File and recovery tests](../../tests/encrypted-files.test.ts), [Native UI checks](../../scripts/test-data-security.mjs), [Node crypto APIs](https://nodejs.org/docs/latest-v24.x/api/crypto.html)

Recovery requires both the password and the encrypted data/key envelope. A password cannot recover missing data, an overwritten root key or a device whose only key copy was DPAPI-protected. Preserve recovery wrapping when moving existing encrypted state. Portable archive design remains deferred.

## Keys across PCs

Generate each installation's database key locally. DPAPI normally binds protected material to matching logon credentials and the original computer; roaming-profile exceptions exist. Copying `.dpapi` files is not a general recovery or migration protocol. Keep provider credentials local, consistent with [ADR 0004](../adr/0004-independent-knowledge-replicas.md). [DPAPI behavior](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata)

Candidate knowledge sync decrypts within the trusted server process, transfers through the authenticated paired-device protocol and persists with the recipient's local key. Snapshot and asset staging is encrypted. Disposable peer tests used independent local keys and reject plaintext protocol downgrades. Each device can auto-unlock its own copy. Revoking pairing stops future access through that protocol; it cannot erase data or keys already copied by the former peer. [Peer and staging tests](../../tests/encrypted-storage.test.ts)

The candidate currently rejects home-server export and import for encrypted configurations before creating a transfer. That temporary limitation conflicts with the existing supported move in [ADR 0005](../adr/0005-explicit-home-server-migration.md). Paired knowledge sync remains supported. A future encrypted home move needs to preserve the recovery envelope, qualify password recovery under the destination Windows identity, retain the old stopped-server rule and pause imported unfinished work. No portable archive UI is required for this security work. Credential migration or routine credential sharing would contradict ADR 0004's local-only rule; database encryption alone does not require changing it.

## EFS alternative

Windows EFS can transparently encrypt files for an authorized user without changing the SQLite binding. `cipher /e` on a directory marks subsequently created files for encryption. Detection must check the actual filesystem/capability and every live data location, including WAL, journals, assets, checkpoints and temporary files; a successful command for one folder does not establish complete coverage. [Microsoft cipher documentation](https://learn.microsoft.com/en-us/windows-server/administration/windows-commands/cipher)

EFS also supplies plaintext to ordinary file reads by the authorized user. Normal backup APIs can therefore produce plaintext; preserving encrypted streams requires the raw EFS backup APIs. Recovery requires exporting and protecting the certificate/private key. EFS is a useful host option, but its filesystem and certificate migration requirements make it a poor portable archive format. It offers no same-user shell boundary. [EFS backup behavior](https://learn.microsoft.com/en-us/windows/win32/fileio/backup-and-restore-of-encrypted-files), [Recovery-key backup](https://learn.microsoft.com/en-us/troubleshoot/windows-server/certificates-and-public-key-infrastructure-pki/back-up-recovery-agent-efs-private-key)

## Application validation and remaining gates

The repeatable Windows Node24 fixtures now exercise application paths in addition to the original binding probe:

- [Encrypted storage tests](../../tests/encrypted-storage.test.ts) preserve existing FTS5 and vector data, verify WAL and cipher-aware copies, reject wrong keys, exercise encrypted checkpoints and independent-key peer staging, and terminate a fixture during rekey. The interrupted 32 MiB fixture resumes encryption with all 64 original 512 KiB payloads intact.
- [Restore](../../tests/restore.test.ts) and [schema tests](../../tests/schema-migrations.test.ts) cover encrypted restoration and forward/reverse schema evaluation while preserving retained evidence and newer task controls.
- [Data protection tests](../../tests/data-protection.test.ts) cover activation, missing/corrupt keys, recovery, protected drafts and checkpoint manifests, concurrent initialization and draft-writer exclusion. A native Windows fixture verifies the restricted ACL on an existing child.
- [Native desktop checks](../../scripts/test-data-security.mjs) cover master-password change, wrong-password preservation, recovery after removing fixture DPAPI material, retained drafts and the startup encryption progress worker.

Offline migration first verifies the existing database, checkpoints WAL, changes to DELETE journaling and uses native rekey. It verifies integrity again and reopens with the key before publication proceeds. The interrupted-journal fixture tests this chosen strategy; it does not prove recovery from every power-loss timing or storage failure. [Migration implementation](../../apps/server/src/security/database.ts), [Rekey constraints](https://utelle.github.io/SQLite3MultipleCiphers/docs/configuration/config_sql_pragmas/#pragma-rekey--hexrekey)

Activation covers the database, managed assets, checkpoints, draft `input.json` and historical `input.json.*` copies, connection secrets and managed self-change/handoff SQLite copies. Ordinary workspaces, development source, generated tool files, model temporary files and historical operational metadata remain outside content encryption. Existing plaintext replacements do not establish forensic erasure on SSDs. A corrupt self-change or handoff SQLite copy can block activation; the candidate preserves it and fails closed.

Packaged replacement, the installed data directory's upgrade, recovery on another machine or Windows identity, and encrypted whole-home migration remain unverified. Capability gates reject older unqualified components for protected storage, but this does not certify every historical rollback path or native artifact. Root-key rotation is separate from the tested master-password wrapper change. Finish these qualification steps before claiming them, and obtain the owner's permission before stopping installed Ada. No live migration has occurred.
