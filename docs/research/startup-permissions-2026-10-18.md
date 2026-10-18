# Startup permission delay and stale failure

Issue [#90](https://github.com/zF4ke/ada/issues/90) records Windows events from the affected PC. Ada Server spent 117.048 seconds in its PowerShell permission helper, and the desktop spent 108.612 seconds. The helper await preceded the desktop window and the server's first progress report. Those events establish helper lifetime, not which internal operation consumed it. The later exact ACL fast-path check took 181 ms, with 1,754 ms for the complete PowerShell process.

## Reproduction

The regression in `tests/server-startup.test.ts` starts a fake HTTP server with a 600 ms delay and gives ordinary startup a 250 ms inactivity limit. The launcher rejects with `stopped making progress`. After authenticated health succeeds, a second `ensureServer` call must retain the original attempt, clear its failure and launch no second PID.

Before the fix, this command failed in about one second with `failed !== ready`:

```powershell
node --test --test-name-pattern='late authenticated' dist/tests/server-startup.test.cjs
```

The early healthy return skipped status reconciliation. The server also stopped reporting before its long permission await. Concurrent callers had no shared ownership around ACL repair.

## Implementation

`AdaDataDirectory.exe` replaces the PowerShell startup dependency with a small .NET Framework helper. A named global mutex covers ACL reading and repair across processes and Windows sessions. A waiter rereads the ACL after ownership is available. Windows releases ownership when a helper exits, including forced exit.

The fast path still requires exactly three distinct explicit Allow rules, all FullControl with both container and object inheritance, no propagation restriction and disabled inherited root permissions. The identities remain the current user, SYSTEM and Administrators. Repair uses the same Directory ACL APIs and keeps propagation to inheriting descendants. The wrapper retains dedicated-root and real-path validation; the native helper also refuses reparse-point ancestors and drive roots. Missing helpers, timeout, nonzero exit and missing completion output fail closed.

The helper reports path validation, actual ownership waits, ACL checking, repair, verification and completion. Completed stage durations remain in the server's retained status. Total helper time also includes process startup. No heartbeat claims that an unchanged operation has advanced.

Cancellation and the caller's timeout refuse access and detach from the helper. They do not terminate an ACL write during propagation. An active repair finishes under the mutex; a waiting helper checks whether its owning process has exited before proceeding. Quitting during protection is checked separately with `node scripts/test-startup-progress.mjs --quit-only`.

The server reports `protecting-data` before starting the helper. This phase uses the existing helper's five-minute bound. Ordinary startup keeps its 45-second inactivity limit and 60-second initialization budget, excluding time spent protecting data. Recognized handoffs keep their own recovery budget. Other stalled work still fails, and protection has an absolute bound.

The desktop opens a sandboxed status window before protection, without taking focus. It uses shared semantic tokens and body typography. Its elapsed counter is display-only. Content encryption keeps its separate existing progress window. The startup window closes on readiness or application quit.

The server publishes a launch nonce with its connection descriptor and records readiness after runtime initialization. A later authenticated connection can clear a failed record only when its nonce and PID match the retained attempt. Serialized status writes still reject older attempts. Descriptors from older builds without this nonce remain usable but cannot authorize client-side reconciliation.

## Validation and limits

On this development PC, the old helper took 369 ms for the initial repair of a disposable 500-file tree and 273 ms for its next check. The remote delay did not reproduce here. In one native run, four concurrent helpers performed one repair, which took 66 ms inside the helper, and a subsequent complete wrapper check took 72 ms. These are local fixture measurements, not a prediction for the affected PC.

`tests/data-directory.test.ts` audits every entry in a retained tree of 500 files and 40 directories. It checks concurrent provisioners, the exact fast path, invalid inheritance, an extra reader, link and root refusal, abandoned ownership, fail-closed timeout and helper resolution in installed, bootstrap, server and self-updated layouts.

`scripts/test-startup-progress.mjs` holds the real native mutex for 47 seconds in two disposable homes. One runs the actual desktop bootstrap with fake HTTP/model behavior; the other runs a fake startup server through the real launcher and permission helper. It verifies the status window before release, an unchanged progress timestamp beyond 45 seconds, eventual readiness, one server PID and no retained failure. The window is off-screen and nonfocusable. It captures 320 and 460 pixel widths and compares computed family, size, weight and line height with rendered conversation text. Evidence is written to `artifacts/startup-progress/`.

The affected PC was not restarted or modified. No real inference, model loading or LM Studio startup was used. The original helper's internal 109–117 second operation remains unproven. Future stage timings can separate path validation, lock waiting, ACL reads and repair. Native window appearance on physical monitors, every retained-tree shape and another Windows account remain separate checks.
