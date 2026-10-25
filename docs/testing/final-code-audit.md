# Production code audit for Ada 0.16

The final pass reviewed production code by domain after adaptive recall and plugin implementation. It checked existing behavior as well as the feature diff. Findings required a concrete failure or a traced unreachable path before a repair. This is source review with focused regressions, not proof that every Windows application or every branch behaves correctly.

## Coverage

| Domain | Review |
| --- | --- |
| Conversation, knowledge, models, Codex, work, devices, schedules and storage | Full source reads, including all 24 SQL migrations. Native browser and screen modules were assigned separately. |
| Desktop | Every source file inventoried. 173 files received source review, seven targeted review and 51 assets or styles inventory. Four installer modules were assigned to the installer pass. Rendered checks cover the changed settings, library, connection and manager interfaces. |
| Protocol and protection | All 46 protocol source files and six shared security files read collectively. |
| Native helpers and packaging | Native C# helpers, background and foreground adapters, browser ownership, packaging, NSIS and build inputs read. Installer implementation review is identified separately from independent feature review. |
| Startup and HTTP | Full reads of runtime construction, main startup, maintenance, event delivery, authenticated routes, proxying and shutdown. |
| Plugins and self-change | Package resolution, immutable inputs, grants, workers, state, source assembly, evaluation, handoff and recovery reviewed. Implementation review and independent standards/spec review remain separate. |

Per-file review ledgers and hashes are retained in the local `artifacts/final-audit-*` reports. Assets and most existing CSS were inventoried rather than read as executable code. Rendered checks and native fixtures do not exercise every possible app, machine configuration or external account response.

## Repaired defects

- Erasure left model thinking text behind, including after a late attempt save. Both deletion and late-save projection now remove it.
- Default passage paging could split a Unicode surrogate pair. Default boundaries now preserve the whole character; explicit invalid boundaries still fail.
- OpenCode staging files survived some launch failures. Setup and launch now share the cleanup boundary.
- A native Codex context-limit event used the wrong error classification and bypassed bounded context recovery.
- Missing relationship lookups could produce undefined tool receipts. They now report unavailable evidence.
- An unfinished local-provider error body could block failure handling. Error-body reads now have a bounded deadline.
- Noncanonical IPv4 notation could escape the intended Tailscale address boundary. Pairing also now verifies the invited endpoint before accepting a reply.
- Browser observations treated mixed-case password types as ordinary fields. They now use the browser's normalized input type.
- Interactive documents compared character count with a byte budget. The parser now measures UTF-8 bytes.
- Numeric plugin settings, including zero, opened blank. The form now preserves numeric state and submits numbers.
- A failed Costs refresh erased the last valid totals. It now retains those totals beside Retry and clears them when the server changes.
- Server-only installations had plugin IPC without a library or connection interface. The manager now exposes both destinations.
- A second launch during plugin initialization could read an uninitialized companion variable. Its declaration now precedes the asynchronous initialization.
- Failed manager cleanup could leave an invisible process and destroyed window. The window now stays usable until owned cleanup succeeds.
- Installer restart confirmation accepted maintenance or failed-runtime health. It now waits for ready health and records the attempted restart.
- The obsolete merge sender targeted the installed server despite the isolated merge workspace replacing that path. Removed the helper and its dedicated obsolete tests.
- Dependency reuse omitted the new plugins workspace manifest from its identity. It now invalidates reuse when that manifest changes, preventing stale dependencies from skipping installation checks.
- Prepared uninstall recovery omitted newly committed uninstall markers from its expected selection. Commit and recovery now share that selection calculation, with repeated recovery checked for both namespaces.
- Input redaction confused Google access-mode selectors with stored OAuth access tokens. Secret input annotations now distinguish private action arguments from stored credential fields.
- Malformed prepared resources could leave a plugin worker open. Validation now stays inside the owned cleanup boundary.
- Task-hook failures discarded their specific cause. The task now receives a bounded, redacted diagnostic.
- Offline composition packaging could not find the verified ripgrep archive in the incoming build kit. Packaging now retains that archive and checks it through the same verified-download path on later builds.
- Scaled Setup preparation could crop action labels and expose Review before a build was ready. The progress group now scrolls together, buttons keep one icon/label row and hidden actions stay hidden.
- Source handoff recovery could restore an older uninstall marker over a newer owner reinstall. Both namespace comparisons now include inventory markers and use lock-local exact-state checks.
- A compatible client-only update from a pre-plugin release could omit bundled integration views. Candidate assembly now retains verified incoming views as build-only inputs without enabling server packages or accounts.
- Build dependency reuse omitted workspace-local packages and copied workspace aliases toward cached source. It now copies the complete matching cache and makes aliases resolve to candidate source.
- Empty stderr hid useful evaluator stdout and could label a failed check "Passed.". Failing checks now retain their actual output and exit status.
- Offline npm installation left Electron's lazy binary provisioning implicit. Composition preparation now verifies the exact cached archive and runs the official installer with network creation blocked before checks begin.
- An accepted shutdown during startup could lose a race to startup error handling, exit with code 1 and leave its connection descriptor. Startup now awaits the shared cleanup. Accepted stops exit cleanly; genuine startup and cleanup failures still report an error.
- Composition packaging reconstructed compiled inputs only from the old client, omitting verified incoming views that assembly had retained. It now carries the exact incoming host through the build environment and validates both input sets. Missing references report a composition mismatch before JSON canonicalization.
- Source bundling forced line-ending normalization and rejected unchanged CRLF package blobs. It now uses ordinary staging while retaining exact tree and clean-status checks. Git documents the distinction between [forced renormalization](https://git-scm.com/docs/git-add#Documentation/git-add.txt---renormalize) and [automatic line-ending conversion](https://git-scm.com/docs/gitattributes#_text). Regressions preserve both normalized source and raw CRLF inputs across installed round trips, and still reject changed bytes.

Feature review also repaired Git selector handling, cancellable acquisition jobs, exact pending-generation cancellation, canonical integration guidance, dependency-aware disable/uninstall and rollback-compatible plugin state. Those changes have separate plugin regressions.

## Validation and limits

Focused regressions use fake providers, disposable stores and isolated browser contexts. No local models were loaded. The live recall answer comparison used synthetic histories through an explicitly selected subscription route; its results and costs are in [the comparison report](adaptive-recall-answers.md).

Native installer fixtures verify client-only and server-only layouts, migration and reverse recovery, retained facts and owned process cleanup. UI checks compare computed typography and rendered geometry at narrow and normal widths. The combined release also requires the complete generated test suite, final packaged checks and installed runtime identity verification.

Owner-upgrade verification exposed a case the small native fixtures missed. A large archive exceeded Setup's generic three-minute process deadline during schema evaluation. Recovery restored the previous installation before applying the migration. Schema evaluation, application and recovery now share a separate fifteen-minute deadline, and Setup names data validation and migration in its progress. Deadline errors identify the operation instead of claiming startup failed.

Schema-only identity checks no longer calculate unused row digests. Retained-value checks, receipt-trigger checks, integrity checks and forward/reverse roundtrip validation remain. A disposable 64 MiB comparison completed the same evaluation in 3,490 ms before the change and 2,556 ms afterward. This is a single synthetic timing, not a general performance claim. A virtual-clock regression reproduces the original valid four-minute evaluation failure and checks the repaired success and deadline-error paths.

The Windows permission helper validates the data-folder root ACL. Explicit child-file ACL behavior remains an unverified source observation. Automatic approval review rejected the disposable permission-changing reproduction, so this audit made no permission change and does not claim that case passed.

Independent review caught the matching desktop observer bound. Only schema-bearing pending or selected-engine handoffs now receive enough time for candidate migration and reverse recovery. Ordinary startup and handoff deadlines stay unchanged. Delayed real-startup fixtures cover both migration states and their absolute timeout paths; the ordinary stalled-handoff regression remains green.

