# Installed self-change acceptance

`scripts/test-installed-self-change.ts` exercises the full source path in isolated Windows data. It uses the packaged source and compressed tools, an empty development checkout, and a PATH containing only Windows system programs. It does not use the development repository's dependencies, Git, npm, model credentials, or owner data.

Build and package the same committed source, then run the compiled harness with the packaged Node executable:

```powershell
release/Ada/resources/server/node.exe dist/tests/test-installed-self-change.cjs --package=release/Ada --report=artifacts/installed-self-change.json
```

The harness rejects a dirty source bundle or a package whose source differs from its own compiled source identity. Dependency installation uses the managed Node/npm, the lockfile and `scripts/install-dependencies.mjs`. The bootstrap uses the official locked SQLite prebuild, runs other setup hooks and exercises the native dependencies. Each baseline and candidate validates its own dependencies before building. It needs network access to npm and Electron downloads on first use. The report records bundled source, compressed tools, and expanded tool sizes.

`self_change_contract` supplies `sourceInspection` separately from `sourceCheckout`. The inspection path points to the source snapshot of the installed or selected running release, with its commit and source hash. Ada verifies its file inventory before returning it. A selected release also seals the snapshot manifest. This lets evaluator design inspect the current code even when the preserved development branch is older. The snapshot is for reading; `sourceCheckout` still supplies the repository for candidate preparation, and only the returned candidate should be edited. Development-only installations without a bundled snapshot receive exact-revision Git inspection guidance instead of a path that falsely claims development HEAD is current.

The retained evaluator builds both server and desktop for each baseline and candidate. It observes the authenticated server health response and the composer placeholder in a real Electron window. The baseline must build and fail the requested change criteria. The candidate must pass all criteria. Qualification commits the change, and a second build stamps that commit into the package before sealing it.

Both staging paths reject packages whose recorded build commit differs from the qualified source commit, even when their source hashes match. The tool error directs the task to rebuild and retry the same proposal. This prevents an installer upgrade from recording an older commit as the next change's baseline after active release selection is cleared. Server and desktop commit checks have separate regression cases.

The harness then adopts the complete package through the coordinator and an already open desktop. It checks the actual process replacements, rendered placeholder, server response, and retained owner input. A temporary loopback debugging port exists only in the disposable candidate for these native observations. No test changes enter the development repository or the owner's installation.

It restarts through the original installed launchers, upgrades the isolated installation from the qualified package, retains the candidate history, and runs a second change from the upgraded source. Finally, it prepares another candidate and verifies that its baseline is the second adopted commit.

The JSON report distinguishes native Windows testing with a clean PATH from a separate clean Windows VM. It also records that no model authored these fixture changes. This test proves the installed infrastructure path when it passes. It does not prove live model behavior, a remote host's access configuration, or a clean VM that was not used.

Use `--keep` to retain fixture data and screenshots for inspection. Otherwise, cleanup stops only executables whose resolved paths are inside the verified temporary fixture directory.

## Bootstrap interruption

`scripts/test-bootstrap-recovery.ts` cancels an actually started extraction job after bundled source verification. It requires proof that the Windows job released its processes, removes the interrupted staging, retries provisioning and checks the original source manifest and owner evidence. It uses disposable data and leaves the installed package unchanged.

```powershell
release/Ada/resources/server/node.exe dist/tests/test-bootstrap-recovery.cjs --package=release/Ada
```

The report is `artifacts/bootstrap-interruption.json`. This proves interruption and retry on the current Windows host. It does not establish a separate clean Windows VM.

## Live authored change

`scripts/evaluate-installed-live-change.ts` starts an isolated installed server, enables the existing Codex subscription route and asks Ada to author, evaluate, build and adopt a combined desktop and server change. The supplied goal specifies the observable result. Ada authors its own edits and evaluator. The runner does not patch the candidate or finish the task for the model.

```powershell
release/Ada/resources/server/node.exe dist/tests/evaluate-installed-live-change.cjs --live --package=release/Ada
```

PATH contains Windows system tools and the existing Codex connector binary. It does not expose system Git or npm. Ada provisions the bundled source and managed build tools. The model uses the current user's existing account through the normal connector; this is a prerequisite, not a fresh-account or clean-VM claim.

The task builds both tested sources, reads the compiled renderer and starts a separate authenticated server for the evaluator. It does not open native windows. Inspect the adopted client afterward through a separately coordinated native check before claiming end-to-end desktop acceptance.

Run `node scripts/observe-installed-live-change.mjs` after the live task passes. It waits for the fixture server's connection record, observes the exact placeholder in the adopted native client, checks retained owner evidence and restarts through the original installed launcher. The 30 September 0.6.1 run passed both stages with GPT-6.1-Sol. Ada authored the edits and evaluator without help, and committed them as `Add installed live acceptance markers`. This used the current Windows PC and an existing subscription, not a separate clean PC.

The runner preserves its disposable installation and report at `artifacts/installed-live-change.json`. `--resume` observes the same retained task after restarting its coordinator; it does not start another task or replace the model's work. There is no task duration limit. Failed proposals and attempts remain available in the fixture.

## Launch roles

The client, server manager and headless server-start follow executable selection with separate readiness and failure records. Replacement launches retain their role. An open manager cannot satisfy the client's readiness gate, and client readiness cannot satisfy an open manager. Compatible code releases also select the manager entry and retain separate boot receipts. Server-only updates own `resources/manager`, including its entry, renderer and preload.
