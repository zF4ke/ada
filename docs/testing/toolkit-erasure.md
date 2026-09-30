# Toolkit file erasure

Toolkit checks and actions unpack their retained program inside `workspaces/<task-id>/.toolkit-runs/<job-id>`. A sibling receipt records the task, admitted attempt, coordinator PID and Windows job. A confirmed process release removes both the unpacked files and receipt. Unconfirmed ownership preserves them.

Permanent deletion refuses unresolved process ownership. Pending file cleanup checks toolkit ownership before removing assets or task workspaces. It cannot report completion while a live coordinator or Windows job still owns an affected cache. Legacy unowned `toolkit-runs` files also keep cleanup pending.

At process startup, after acquiring the coordinator's OS lock, Ada checks interrupted caches. The native helper opens the named Windows job and reads its active process count. An exited coordinator alone cannot establish release. Legacy caches lack job mappings, so cleanup requires all AdaJob helpers to be absent. Failed checks or blocked file removal preserve the deletion fence.

Recovery records confirmed process release while retaining an uncertain application outcome. It does not replay an interrupted action or invent a successful result.

`tests/toolkit.test.ts` covers injected unreleased checks and actions, a compiled private canary, pending deletion receipts, legacy cleanup and real Windows job probes. A separate child coordinator fixture leaves an interrupted cache with its actual PID. The next real coordinator exercises the startup hook, releases ownership, preserves the application's prior state and completes authenticated source erasure. These tests use disposable data and do not invoke models or owner tasks.

Run after building:

```powershell
node --test dist/tests/toolkit.test.cjs dist/tests/deletion.test.cjs
```
