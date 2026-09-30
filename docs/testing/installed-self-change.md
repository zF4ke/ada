# Installed self-change acceptance

`scripts/test-installed-self-change.ts` exercises the full source path in isolated Windows data. It uses the packaged source and compressed tools, an empty development checkout, and a PATH containing only Windows system programs. It does not use the development repository's dependencies, Git, npm, model credentials, or owner data.

Build and package the same committed source, then run the compiled harness with the packaged Node executable:

```powershell
release/Ada/resources/server/node.exe dist/tests/test-installed-self-change.cjs --package=release/Ada --report=artifacts/installed-self-change.json
```

The harness rejects a dirty source bundle or a package whose source differs from its own compiled source identity. Dependency installation uses the managed Node/npm, the lockfile and `scripts/install-dependencies.mjs`. The bootstrap uses the official locked SQLite prebuild, runs other setup hooks and exercises the native dependencies. Each baseline and candidate validates its own dependencies before building. It needs network access to npm and Electron downloads on first use. The report records bundled source, compressed tools, and expanded tool sizes.

The retained evaluator builds both server and desktop for each baseline and candidate. It observes the authenticated server health response and the composer placeholder in a real Electron window. The baseline must build and fail the requested change criteria. The candidate must pass all criteria. Qualification commits the change, and a second build stamps that commit into the package before sealing it.

The harness then adopts the complete package through the coordinator and an already open desktop. It checks the actual process replacements, rendered placeholder, server response, and retained owner input. A temporary loopback debugging port exists only in the disposable candidate for these native observations. No test changes enter the development repository or the owner's installation.

It restarts through the original installed launchers, upgrades the isolated installation from the qualified package, retains the candidate history, and runs a second change from the upgraded source. Finally, it prepares another candidate and verifies that its baseline is the second adopted commit.

The JSON report distinguishes native Windows testing with a clean PATH from a separate clean Windows VM. It also records that no model authored these fixture changes. This test proves the installed infrastructure path when it passes. It does not prove live model behavior, a remote host's access configuration, or a clean VM that was not used.

Use `--keep` to retain fixture data and screenshots for inspection. Otherwise, cleanup stops only executables whose resolved paths are inside the verified temporary fixture directory.
