# Windows engine updates

Researched 2026-09-26 against first-party documentation. The implementation and evidence below extend the original design proposal. No running owner process was stopped, replaced, or tested.

## Implementation evidence

Complete packages now have a separate staging and activation path in `engine-packages.ts`, `engine-state.ts`, `engine-host.ts`, and `engine-handoff.ts`. The original installed entries route launches to the selected package. A bounded worker switches the standalone Node coordinator after ownership is released. Another worker replaces an open Electron client and restores the installed client if startup fails. The coordinator requires a recent, live desktop report for the exact handoff and package before adoption completes.

Critical selection and handoff records retain hashed recovery copies. Interrupted workers can join an already healthy candidate. Failed candidates restore the previous compatible module selection as well as the engine selection. Both versions retain the current database. Schema-changing packages remain rejected pending evaluated migration support.

`scripts/test-engine-package.ts --desktop` passed with complete isolated packages, actual Node and Electron process replacement, restored package selection, original-shortcut routing, and retained later owner input. The test uses the same verified Node 24.21.0 and Electron 44.4.5 versions at different executable paths. It does not establish compatibility with another engine version. `scripts/test-engine-desktop.mjs` separately passed candidate startup and missing-executable fallback. `tests/engine-handoff.test.ts` covers interrupted-worker reuse, failed startup with a prior module selection, and corrupted primary control records.

The packaged desktop test exposed Electron's virtual ASAR directory behavior. Package hashing now uses `original-fs` inside Electron so the desktop and standalone Node verify identical physical bytes. This follows [Electron's archive checksum guidance](https://www.electronjs.org/docs/latest/tutorial/asar-archives#treating-an-asar-archive-as-a-normal-file). Windows transient rename contention also appeared under concurrent readers; atomic publication now retries those bounded transient failures.

Spec review found no remaining issue in the corrected handoff-readiness check. Standards review found no documented-rule violation; it noted that the generic control-record file API could become harder to maintain as more recovery states are added. Schema migration, broader failure schedules, and cross-version engine validation remain separate work.

## Verified constraints

Windows maps executable images into processes and enforces restrictions on writing or deleting those images. Install a complete candidate in a different directory and retain the running directory. Renaming or overwriting a running executable is not a sound activation mechanism. [Microsoft executable images](https://learn.microsoft.com/en-us/windows-hardware/drivers/ifs/executable-images), [DeleteFile](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-deletefilew)

Electron's `app.relaunch({ execPath, args })` executes the specified program after the current Electron instance exits. It does not itself quit; repeated calls schedule multiple instances. `app.exit()` skips quit handlers, and Windows shutdown can skip lifecycle events. Durable recovery cannot depend on a quit callback. These guarantees concern Electron, not Ada's detached Node server. [Electron app lifecycle](https://www.electronjs.org/docs/latest/api/app#apprelaunchoptions)

Node supports direct executable spawning with an argument array. Windows children can outlive their parent with `detached: true`; `unref()` and independent standard streams prevent the parent from waiting. Use `windowsHide: true`, an absolute executable path, explicit arguments, and no shell. A successful spawn is not application readiness. [Node child processes](https://nodejs.org/api/child_process.html#child_processspawncommand-args-options)

Windows named pipes disappear when their last reference closes, including process exit. This supports Ada's current ownership mechanism; a retained PID file is not equivalent. [Node Windows IPC](https://nodejs.org/api/net.html#ipc-support)

Squirrel.Windows documents separate `app-<version>` directories and shortcuts through an updater that chooses the application version. This is evidence for the directory/launcher pattern, not a recommendation to add Squirrel to Ada. [Squirrel installation layout](https://github.com/Squirrel/Squirrel.Windows/blob/develop/docs/using/install-process.md)

## Current boundary

[`RuntimeReleases.stage`](../../apps/server/src/self-change/releases.ts) seals server files and optional sibling desktop files. It requires the current Node version. [`RuntimeHost`](../../apps/server/src/self-change/host.ts) swaps server factories inside the existing Node process. [`DesktopRuntime`](../../apps/desktop/src/runtime-selection.ts) requires the running Electron version and replaces the desktop entry only. [`bootstrap.ts`](../../apps/desktop/src/bootstrap.ts) remains the installed bootstrap, and [`connection.ts`](../../apps/desktop/src/connection.ts) starts or joins the detached server. Neither mechanism replaces the executing engine or server host.

[`package.mjs`](../../scripts/package.mjs) already creates a complete portable tree containing Electron, `resources/app`, standalone Node, server entries, and native dependencies. Make that tree the full-engine release unit. Keep the current module update path for compatible code-only changes.

## Proposed handoff

The following is design inference, not behavior supplied by Electron.

1. Stage a sealed complete package under the data directory, for example `engine-releases/<id>/package/`. Include engine binaries, bootstraps, native modules, manifest hashes, platform, architecture, Node/Electron versions, protocol, schema, and evaluated source identity. Validate with the candidate Node in an isolated data directory. Never load candidate native modules into the old Node process. Retain current and previous packages; defer cleanup entirely for the first implementation.
2. Preserve one small initial launcher contract. On every ordinary launch it resolves the selected package before loading application code, starts that package, and exits. Existing shortcuts must continue to work. It can initially be the installed Electron bootstrap redirecting with `app.relaunch({ execPath: selectedAdaExe, args: explicitArgs })`. The selected package must recognize that it is already selected and never redirect to itself. Operational bootstraps and both engines then update together. The initial routing code remains a recovery dependency.
3. Let the current server authorize the request and use `prepareRuntimeSwitch()` to checkpoint and reach its safe point. Persist a handoff identity, expected/current/previous references, checkpoint, and phase. Start one bounded handoff worker using retained, already working Node code. The worker owns a separate data-directory-scoped OS lock and acknowledges readiness before the old server closes. It performs no task coordination or database writes.
4. Close the old server and its SQLite connection before releasing its existing coordinator ownership pipe. Remove its connection descriptor before releasing that pipe, so old cleanup cannot delete a new descriptor. All normal launchers must respect the handoff record and worker lock, and join the handoff rather than independently starting installed code. The candidate still must acquire the coordinator pipe before opening SQLite. Lock acquisition, not an elapsed delay or PID probe, admits a coordinator.
5. The worker starts the candidate's standalone Node entry and observes authenticated health for the exact handoff and package identity. Keep work suspended while confirming readiness. If the desktop is open, hand it the verified executable target; invoke Electron relaunch once after its own cleanup. Desktop readiness must report that same package and handoff, not merely an existing healthy UI. A closed desktop need not open just to confirm a server update; validate it in isolation and report its live adoption when next opened.
6. Commit selection only after the required readiness evidence. Resume the chosen server and record the switch result. On candidate failure, stop only that handoff's candidate, establish that it released ownership, restore the previous selection, and start the previous complete package once. Both versions use the current compatible SQLite data. Do not copy the checkpoint over live state.
7. The worker exits after success, one rollback, or a bounded recovery-required result. It never spawns another worker. A later owner launch can recover an unfinished record under the same handoff lock. If a matching candidate is already healthy, reconcile its state instead of starting another. If startup was interrupted, choose the retained previous package. A timeout alone never authorizes a second coordinator or killing a PID of uncertain identity.

Persist the intent before launching a candidate, and distinguish `prepared`, `starting`, `ready`, and `committed`. A boot marker must precede execution of candidate bootstrap code, including code that might throw before Ada's normal handlers exist. Use flushed temporary records and rename publication as the existing release code does. Keep a validated previous record for unreadable or interrupted publication. Do not claim power-loss durability solely from a successful rename; test filesystem failure paths separately.

`app.relaunch` alone is suitable for changing the Electron executable, but cannot recover a candidate executable that fails before its bootstrap runs. The bounded worker supplies that missing observation. Do not put engine replacement through Ada's generic shell-attempt helper: its kill-on-close ownership has a different lifetime contract. See [existing process ownership research](windows-process-ownership.md).

## Integration seams

| File | Change |
| --- | --- |
| `self-change/releases.ts` | Add a distinct full-package manifest and verification path. Preserve module compatibility checks; select engine packages by validated identity rather than arbitrary paths. |
| `self-change/host.ts` | Route an engine switch to the handoff after existing authorization and safe-point checks. Do not load its factory in the old engine. |
| `server/main.ts` | Expose orderly exit and ownership release; gate suspended startup on handoff identity; publish engine identity with health. |
| `desktop/bootstrap.ts` | Resolve complete-package selection before application loading, implement a single guarded executable relaunch, and report readiness/failure. |
| `desktop/runtime-selection.ts` | Keep module selection scoped to its engine generation; do not recursively inherit the previous engine's module selection. |
| `desktop/connection.ts` | Resolve Node and server entry from the same selected package; join active handoffs and require matching health. |
| `scripts/package.mjs` | Seal complete packages and validate candidate Node/native dependencies without depending on the owner's installed tree. |

## Validation and commitments

Use temporary data directories and isolated package roots. Test two successive successful engine updates and a rollback; assert constant process depth and that the worker exits. Verify actual Node and Electron version identities, not just manifest text. Kill the test worker or candidate before each phase transition, reopen through the original launcher, and verify recovery. Include missing DLLs, a broken bootstrap, native ABI mismatch, tampering, duplicate launchers, stale descriptors, desktop closed, canceled quit, and delayed readiness. Assert that only one coordinator opens the database and that new messages, stop markers, and external-action observations survive rollback. No test should discover or terminate the owner's runtime by name.

No core commitment in [ADR 0001](../adr/0001-local-runtime-and-revisioned-state.md) needs to change: the standalone coordinator remains independent of Electron, SQLite stays outside the repository, and rollback preserves current compatible data. The implementation boundary must expand beyond in-process module replacement. A stable initial routing/recovery contract is necessary for existing shortcuts and failed-start recovery; replacing that last launcher itself requires a separate later mechanism. Schema migrations and recovery across incompatible schemas remain outside this minimal design.
