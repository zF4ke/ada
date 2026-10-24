# Ada data protection audit

Date: 2026-10-16. Ada 0.10.1 implements encrypted retained storage and master-password recovery, with disposable-data and native Windows checks described below. The owner subsequently authorized installation. The installed desktop and server are running 0.10.1 with a successful health check. Content encryption has not been enabled on the owner's data; it still requires a master password. The 0.9.5 findings below describe the pre-upgrade audit.

## Findings

The installed database uses ordinary SQLite storage without application encryption. A read-only inspection of its first 16 bytes confirmed the ordinary SQLite header. No retained message content was read for this check. The file has no Windows EFS attribute. BitLocker status could not be read because Windows returned `Access denied`; this does not establish whether volume encryption is enabled.

The installed version uses ordinary `better-sqlite3`, enables WAL and writes source bodies, derived records and search indexes into the database. `secure_delete` does not encrypt retained data. The current source has since changed to keyed SQLite3MultipleCiphers opening. See [database implementation](../../apps/server/src/security/database.ts), [SQLite file format](https://www.sqlite.org/fileformat2.html) and [WAL](https://www.sqlite.org/wal.html).

| Data | Installed 0.9.5 protection | Installed gap |
| --- | --- | --- |
| Provider keys, Calendar credentials, MCP credentials and media API keys | Windows CurrentUser DPAPI files | Other programs running as the same user can potentially decrypt them |
| Database, WAL and search indexes | File permissions | Ordinary unencrypted SQLite files |
| Managed attachments and imported originals | File permissions, hashes and byte-count verification | Original bytes remain readable on disk |
| Desktop draft and outbox | Atomic JSON saves | Plaintext `desktop/input.json` and a historical `input.json.ada-backup-*` copy |
| Local API access token | Plaintext `connection.json`, loopback binding, bearer authentication | Reading the descriptor supplies the API credential |
| Paired device tokens | Plaintext `devices.json` and client `client-server.json` | Credential protection was inconsistent with provider credentials |
| Checkpoints and home-server transfers | Verified database/files, manifests and hashes | Integrity checks do not encrypt content |
| Device transfer staging | Local temporary files, authenticated transport | Plaintext snapshots can exist temporarily on disk |

Source evidence: [credential protection](../../apps/server/src/models/credentials.ts), [Calendar](../../apps/server/src/plugins/builtin/google-calendar/client.ts), [MCP](../../apps/server/src/mcp/credentials.ts), [media](../../apps/server/src/media/configuration.ts), [assets](../../apps/server/src/knowledge/assets.ts), [attachment storage](../../packages/protocol/src/attachment-files.ts), [draft storage](../../apps/desktop/src/local-state.ts), [local API](../../apps/server/src/http.ts), [devices](../../apps/server/src/devices/service.ts), [remote client](../../apps/desktop/src/remote-connection.ts), [checkpoints](../../apps/server/src/checkpoints.ts) and [home migration](../../apps/server/src/home-migration.ts).

## Network and local access observations

The running local API listened on `127.0.0.1`. A request to its health endpoint without a bearer token returned HTTP 401. A second listener used the installed PC's Tailscale address. Devices were enabled and the saved configuration contained zero peers at inspection time. No pairing was added or account credential exposed by these checks.

Production device handling rejects browser Origin headers, requires a Tailscale source address and checks a saved peer bearer credential for private endpoints. `/identify` exposes device metadata without pairing. Tailscale carries the HTTP traffic inside its encrypted network; the app does not add HTTPS. See [device listener](../../apps/server/src/devices/service.ts) and [address discovery](../../apps/server/src/devices/tailscale.ts).

The installed data directory, database, local connection descriptor and desktop draft all inherited an allow rule for the local `CodexSandboxUsers` group with `ReadAndExecute, Synchronize`. The owner, SYSTEM and Administrators held full control. This is local access broader than the owner account; it is not evidence that data is public on the internet. No ACL was changed during the audit. Startup hardening must keep the dedicated data root from inheriting development-tool permissions.

## Selected requirements

The owner requested fixes with low-friction data sharing between PCs, strong protection and a master password for recovery. A portable-backup product feature is not requested. Each paired PC should unlock its own local data automatically using its Windows account. Pairing should continue to exchange knowledge without copying machine credentials or requiring the same local encryption key.

Use a random local data key protected by DPAPI, plus an authenticated password-wrapped recovery envelope. The master password should be entered in a dedicated password control, never in chat, command-line arguments, model prompts, task history or logs. Losing both usable Windows protection and the recovery password must not silently create a new empty database.

Protect retained memory, task history and their managed copies, rather than only the main database. Migration must preserve existing data, task controls and pairing identities, survive interruption and fail closed on missing or corrupt keys. The candidate's covered paths and exclusions are listed below. Replacing an old plaintext file does not establish forensic erasure on an SSD.

DPAPI automatic unlock does not isolate data from an unrestricted process running as the owner. An attacker or model-controlled shell with that identity can potentially read live data or decrypt local keys. Stronger isolation requires a separate execution identity, narrow credential-owning service operations and control over local API credentials. A model prompt alone cannot establish that boundary. [Microsoft DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata)

## Implemented source candidate

Each installation generates a random local data key protected by CurrentUser DPAPI. A versioned, authenticated master-password recovery envelope wraps the same key. Daily use unlocks through DPAPI. Password change replaces the recovery wrapper without rewriting the retained data. Password entry uses a dedicated desktop control and guarded IPC, outside model prompts, chat history and process arguments. [Key storage](../../packages/security/src/data-key.ts), [recovery envelope](../../packages/security/src/recovery.ts), [desktop setup](../../apps/desktop/src/data-security.ts)

SQLite uses the pinned encrypted binding in SQLCipher mode, with keyed opening before reads and memory-backed SQLite temporary storage. Managed attachments, retained imports, drafts and manifests use authenticated chunked file encryption. Activation also covers historical `desktop/input.json.*` backups, checkpoint databases and retained self-change/handoff database copies. The local connection descriptor is protected because it contains an API token. [Database opening and copy](../../apps/server/src/security/database.ts), [encrypted files](../../packages/security/src/files.ts), [activation and recovery](../../apps/server/src/security/data-protection.ts)

Device configuration and remote-client pairing credentials migrate to DPAPI after validation and round-trip verification. A protection failure preserves the legacy file. An existing protected file that cannot be opened never falls back to its plaintext predecessor. Startup restricts the dedicated data root to the owner, SYSTEM and Administrators and rejects linked or obviously unsafe root paths. [Protected JSON](../../packages/security/src/protected-json.ts), [directory permissions](../../apps/server/src/security/data-directory.ts)

Paired knowledge sync keeps independent local keys. Its snapshot and asset staging paths are encrypted, and protocol checks reject an unqualified plaintext downgrade. Pairing credentials authorize transfer; the peer does not receive the sender's local root key. Existing runtime and desktop capability checks prevent selecting an older unqualified component for a protected data root. [Device service](../../apps/server/src/devices/service.ts), [capability checks](../../packages/security/src/capability.ts)

## Verified behavior

These checks used disposable data or fixture processes. Process-termination checks terminated their own fixtures, never installed Ada.

| Check | Observed result | Repeatable evidence |
| --- | --- | --- |
| Encrypted SQLite and copies | Existing rows, FTS5, sqlite-vec, WAL and encrypted `VACUUM INTO` remained usable; an unrelated key failed | [Encrypted storage tests](../../tests/encrypted-storage.test.ts) |
| Interrupted rekey | Terminated a fixture during a 32 MiB database's journal write; resumed encryption and verified all 64 original 512 KiB payloads | [Interrupted native rekey test](../../tests/encrypted-storage.test.ts) |
| Checkpoints and restoration | Encrypted checkpoint copies restored while preserving newer control and deletion evidence | [Restore tests](../../tests/restore.test.ts), [activation tests](../../tests/data-protection.test.ts) |
| Schema and paired sync | Encrypted forward/reverse schema evaluation and transfers between independent local keys passed | [Schema tests](../../tests/schema-migrations.test.ts), [storage tests](../../tests/encrypted-storage.test.ts) |
| Files and credentials | Authenticated random reads, tampering, wrong keys, streaming buffers and protected JSON failure behavior passed | [File tests](../../tests/encrypted-files.test.ts), [credential tests](../../tests/protected-json.test.ts) |
| Permissions | Native Windows fixture confirmed an existing child inherited only owner, SYSTEM and Administrators access, including Unicode folder names | [Data protection tests](../../tests/data-protection.test.ts) |
| Master-password UI and startup | Password change, wrong-password preservation, missing-DPAPI recovery, retained draft and the startup progress worker passed on a private test desktop | [Native GUI fixture](../../scripts/test-data-security.mjs) |

Known-byte scans accompany successful keyed reopen and content checks. They detect the fixture's plaintext leaks, not every possible leak or a cryptographic proof. The [storage investigation](encrypted-storage-options-2026-10-16.md) records the binding choice and limits.

## Scope and remaining qualification

This encryption is for Ada's retained database, managed assets, covered drafts, credentials and managed recovery copies. Ordinary workspaces, development source, generated tool files, model temporary files and historical operational metadata are outside that content-encryption scope. The data-root ACL still limits access to files under that root. These exclusions must remain visible in product claims; this candidate does not encrypt every file a task can create on the owner's PC.

The 0.11.0 source implements the encrypted home-server move required by [ADR 0005](../adr/0005-explicit-home-server-migration.md). Every transfer file and its manifest receive authenticated streaming encryption, including workspaces and source history. Import authenticates the complete archive before extraction, binds its recovery record to the envelope opened by the supplied master password, and creates a new destination Windows-protected key blob. Disposable tests cover wrong passwords, tampering, draft authentication, Stop intent, native key rebinding and interrupted publication. Paired knowledge sync remains supported; a portable-backup product feature remains outside scope.

A corrupt SQLite copy under self-change or handoff storage can block activation. The candidate fails closed and preserves it rather than discarding or silently replacing it. Interrupted activation, missing keys and corrupt primary data likewise must not create an empty replacement database.

Password recovery has been tested on the same Windows host after removing fixture DPAPI material. Packaged recovery with a real encrypted fixture database and packaged replacement preserving encrypted fixture data passed. The authorized upgrade of the owner's installation reached fresh desktop readiness and server health with retained data preserved. Encryption activation on that owner's content and recovery on another machine or Windows identity remain unverified. The owner must authorize any further step that stops the installed app.

The installed upgrade exposed a 30-second timeout while Windows propagated the initial directory permissions. After that change completed, 0.10.1 verified the existing owner-only ACL in 268 ms rather than repeating propagation. The initial change now has a five-minute deadline. All seven data-protection tests passed after the patch, including repeat permission checks.

No Discord account was accessed, no local model was loaded, and no password was requested through chat.
