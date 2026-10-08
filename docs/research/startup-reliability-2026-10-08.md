# Windows login startup

Ada has separate Windows login entries for the desktop (`--background`) and the server (`--ada-server-start`). Both use the installed executable. The server remains an independent Node process after either launcher exits.

## Diagnosis

The previous server login command loaded the manager entry and awaited local server readiness. A startup failure reached the desktop bootstrap error dialog. The connection helper stopped waiting after eight seconds, discarded the child's stderr, and did not distinguish an exited child from a slow initialization.

An isolated fixture using the installed Node runtime reproduced that dialog's underlying error: initialization delayed nine seconds was rejected before the server became healthy. A separate fixture with invalid SQLite data showed the same timeout after the backend had already exited. The exact reason for the owner's earlier login failures cannot be recovered from the retained records: those launches did not retain startup progress or an exit outcome. Fresh cold, credential-recovery and concurrent-launch probes also succeeded, so these results do not establish that every earlier failure was caused by slow initialization.

The installed registry entries were inspected without changes. Owner startup preferences, retained data, model settings and running processes were left untouched.

## Startup boundaries

The server login entry now calls the connection helper directly. It does not load the manager interface or choose a desktop update. It skips an intentionally paused or uninstalled server and exits quietly. The Node entry continues to own server engine and runtime selection.

The connection helper checks home availability and installation authority before starting a child and while waiting. An authenticated health response and matching instance identity establish readiness. A descriptor or progress record alone cannot establish it.

Concurrent callers in one process share one pending startup. Across processes, a per-home OS named pipe identifies the current startup attempt. A caller joining a closing owner retries acquiring ownership; EOF, connection refusal and reset are handled explicitly. Canceling one caller does not stop a server another caller is waiting for.

Readiness has separate bounded initialization and engine-handoff windows. Initialization covers credential recovery rather than process creation alone; the two credential recovery operations can each take fifteen seconds. The waiter detects a known child exit immediately and also bounds ordinary initialization that stops reporting progress. A recognized engine handoff uses its absolute handoff deadline because its worker and replacement process do not report the launcher's initialization phases. It does not kill an existing coordinator after a timeout.

`server-startup.json` records a startup identity, process identities, phase, timestamps and a bounded failure code. It contains no prompts, provider responses, credentials or connection token. Writes use a separate per-home OS lock and atomic replacement. Late reports cannot replace a newer attempt or downgrade verified readiness. If retention is unavailable, the launcher and backend each issue at most one sanitized warning and continue; diagnostic storage is not a requirement for launching or serving a positively verified connection. Failure to write an outcome cannot replace the observed backend exit with a file error.

The background client creates its hidden interface and tray before reconnecting asynchronously. A paused, absent or invalid local server therefore remains recoverable through the desktop rather than becoming a bootstrap dialog. Explicit interface loading failures remain outside this connection recovery path.

## Verification

`tests/server-startup.test.ts` exercises delayed initialization, cross-process shared readiness, closing-owner transfer, observed backend exit, paused-home authority, caller cancellation, stalled initialization, unavailable status writers and stale progress updates.

`scripts/test-login-startup.mjs` runs only against an explicitly selected package and isolated temporary homes. It exercises the registry command arguments, cold and warm readiness, concurrent client/server login, paused and uninstalled server skips, retained storage failure, and hidden recoverable background clients. It clears inherited authentication and Electron startup overrides from the fixture environment. Cleanup addresses only fixture child processes and authenticated fixture servers.

A full-suite failure also exposed an unrelated schema compatibility boundary: checkpoint verification still rejected schema 20. The actual engine handoff fixture failed before launching its replacement server, and its cleanup leaked the old server when checkpoint creation failed. The schema boundary is shared with the storage contract; the fixture now closes its old server on failure before replacement readiness as well. Candidate handoff and rollback pass with the current storage schema.

The `release/Ada-oct8-final` package passed the login matrix on October 8. Cold and warm server login completed in 2.20 seconds combined; concurrent desktop/server login became ready in another 2.36 seconds. The full matrix completed in 9.15 seconds. Paused and uninstalled server commands skipped startup, while all three unavailable-server background clients loaded hidden and remained recoverable. Invalid SQLite fixture content was unchanged. Fixture processes and servers were closed afterward.

The first matrix run also passed concurrent startup, then exposed a test selector error: `firstWindow()` returned the navigation window. The fixture now explicitly selects the main app URL; no product change was needed. Twelve source tests and typecheck pass, including the closing-owner race and unavailable diagnostic storage cases. These results qualify the packaged command paths in isolated homes; the next real Windows login has not yet occurred.

The final `release/Ada-oct8-release` package, source commit `dd8480fc161c8e12374e0356055b38f05aabad99`, passed the same matrix in 8.46 seconds. Combined cold/warm readiness took 3.16 seconds, and concurrent readiness took another 1.62 seconds. Fixture data remained unchanged and fixture processes were closed. This repeats the packaged startup evidence without claiming a real Windows reboot occurred.
