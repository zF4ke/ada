# Recovery, checkpoints and self-change

[Guide index](../README.md) | [Recovery diagram](../architecture/system-map.md#recovery-and-self-change)

A checkpoint is a verified local snapshot. Restoration preserves newer notes, explicit Stops, deletions and observed external effects.

## Recovery view

Use **Recovery** to create, inspect, pin or remove checkpoints, preview a memory restoration and inspect selected runtime versions. Checkpoints include a consistent database and the referenced managed assets. Incomplete or changed contents cannot be treated as a valid point.

Retention keeps the configured simple set of recent unpinned points and pinned points. A checkpoint is not encrypted cloud backup. Files outside Ada and provider-held copies are separate.

Memory restore previews differences and applies compatible older understanding as new revisions. It retains later independent input and current control/deletion markers. Model settings have their own preview and restore operation, so a memory restore does not silently change provider access or charging policy.

## A crash is different from Quit or Stop

The coordinator has an OS ownership lock. Two launchers cannot both own the same database runtime. Each desktop connection attempt can perform bounded server startup or recovery. If it fails, the desktop shows the disconnection and tries again with a capped delay until it reconnects or you quit.

Task intent persists independently. Stop is recorded before cancellation and remains in force after restart. An adapter that cannot establish an external outcome leaves an uncertain attempt for reconciliation; recovery does not assume the action never happened.

A stopped task can reach stopped status once all cleanup is proven, even if a historical action's outcome remains uncertain. Its failed or uncertain receipt is preserved, and Resume still cannot replay that action without reconciliation. A pending process or retained resource claim keeps recovery open. Pause uses the stricter unresolved-effect boundary.

The server can outlive the desktop. Closing a pinned panel, hiding the launcher, quitting the client and stopping a task are different operations.

## Ask Ada to improve itself

Example: "Add an EPUB importer, compare it against the current behavior with retained fixtures, and use it on this book once it passes." Ordinary changes can proceed as requested work. Changes to agreed product commitments require discussion with the owner. Continuous autonomous initiation is disabled.

The self-change flow:

1. Record intended benefit, affected behavior, criteria and uncertainty.
2. Create independent baseline and candidate worktrees from the running version's recorded source commit. The checkout provides the Git objects; its current branch does not choose the starting version.
3. Build and evaluate both with the same retained evaluator and observable artifacts.
4. Keep failures and earlier criteria. Reassessing criteria does not qualify different code.
5. Stage exact packaged bytes tied to the evaluated source.
6. Wait for affected work to reach a saved safe point, create a checkpoint and provisionally switch.
7. Inspect actual server and desktop readiness. Restore the prior version if needed.

A request to deploy is not evidence of deployment. The accepted package identity, running server and running desktop are checked separately.

Every new candidate records the runtime and engine it started from. The packaged release retains that base and its final source commit. Staging, request admission and the host's final activation check reject candidates whose base changed. Updating the expected release ID cannot make a stale candidate current. Explicit restoration still selects a previous version.

Ada supplies commit subjects and bodies describing its evaluated edits. Git history retains changed paths, checks and proposal, task, evaluator, evaluation, source and baseline IDs. Older callers get a behavior and file based description. Staging retries preserve existing commits. Older history is unchanged.

When updates overlap, stale-base failures retain their failed receipt and return `base_changed`, the affected proposal ID and exact `rebase_self_change` arguments with key `id`. `rebase_self_change` copies the edits onto the current source in new worktrees. It retains the proposal, evaluator and historical evaluations, returns conflicts to Ada, and requires fresh baseline/candidate evaluation and packaging. Historical passes do not qualify the new source. Ada continues without asking you to resubmit. Tests must still catch accidental removals in the edits.

Ada's system instructions are prompt files bundled into the server. A self-change can edit them, but the new text reaches later model calls only after Ada builds and adopts that version. A new direct tool call also needs a schema, validation and dispatch code in the adopted runtime. Verified toolkit programs add actions through `toolkit_action` without changing the core tool list. The task workspace starts empty and holds evaluators and output files.

### Source on installed PCs

Server installations include a source snapshot with Git history for its exact commit, Node 24.21.0, npm 11.19.0, and compact Git 2.56.0. On first self-change, `self_change_contract` verifies every bundled file and prepares `%LOCALAPPDATA%/Ada/development/checkout` and `development/toolchain`. The server does not need a developer checkout or system installations of Git, Node, or npm. Task shells and evaluators receive the managed tools on PATH.

The source and tools remain outside the replaceable app folder. New installed commits enter the existing Git repository without resetting its branch or removing candidate worktrees. Each evaluated release ships its qualified source commit. Ada creates changes from the running release's commit, regardless of the checkout's current branch.

The installer includes Markdown guides and Git objects for its exact commit, with compressed Git and npm tools. First self-change verifies and unpacks those tools; later tasks verify and reuse them with the server's existing Node. Installer, dependency and source sizes vary with each release.

Installed dependencies occupy additional disk space in each worktree. Run `node scripts/install-dependencies.mjs` in each baseline or candidate. It installs the locked packages and runs dependency and project setup scripts. The locked better-sqlite3 13.0.3 package already includes an official Windows binding, so Ada skips its unnecessary implicit source compilation. Ordinary changes do not need Python or Visual Studio build tools.

Setup verifies real SQLite queries, the vector extension, Canvas rendering, Esbuild compilation and the Electron executable. Use `node scripts/install-dependencies.mjs --reuse` to validate an existing installation when the lockfile and setup inputs are unchanged. This does not change global npm settings. New dependencies retain their installation hooks and may have additional build prerequisites.

A fresh build needs internet access to the package registry and Electron download host. Package downloads use the lockfile's integrity checks and Electron's verified distribution. Cached packages reduce later downloads. Normal app use needs none of these dependency downloads.

Bootstrap records progress and failures in `development/bootstrap.json`. Interrupted preparation can retry; changed files fail verification before they replace managed source. Git objects and existing candidates remain available after upgrades. Never delete the development folder while an update task is using it.

### Disposable worktree cleanup

When scheduling is idle, Ada checks managed candidate and baseline worktrees at most once per day. Completed tasks become eligible after 24 hours and retain dirty or untracked drafts. Stopped tasks with explicit Stop intent are disposable immediately, including their abandoned tracked and untracked edits. Only known build caches are removed with an eligible tree; unknown ignored files prevent cleanup.

Cleanup requires fresh task authorization, no active generation, no unreleased operation or resource claim, and no running evaluation. Current, previous, booting and recovery runtime sources remain protected. Waiting, ready and failed drafts remain available. Proposal metadata, evaluator code, evaluations, source commits and existing candidate branches are retained when their disposable worktrees are removed.

Git removes registered worktrees after exact managed-path and registration checks. A stopped draft relocated from another PC can use a separate orphan path only when its regular `.git` marker points to missing worktree metadata. Root and parent links are refused; descendant dependency junctions are unlinked without traversing their targets. Cleanup skips unverifiable targets and never guesses missing historical commits. This is selective disposal, not recursive removal of the data directory. See [cleanup evidence](../research/self-change-cleanup-2026-10-09.md).

A developer can override the managed location using `ADA_SOURCE_REPOSITORY` or `%LOCALAPPDATA%/Ada/source-checkout.json`. The file contains `{"path":"C:\\path\\to\\ada"}`. Keep that checkout clean and make the running source commit available there.

With a remote client, self-change runs on its selected server host. Changing that host does not install a new desktop on every connected PC. Each client updates its local app through Setup. A paired client/server PC has its own managed source and can change its own installation.

## Two update paths

### Building a shared installer

`npm run installer` requires a clean checkout and checks this PC's active module and engine source commits before packaging. If either commit is missing from the development branch, packaging stops and names the commit and proposal. Merge the candidate branch or cherry-pick its commits, resolve conflicts, and validate the combined source. Equivalent cherry-picks pass the check. For an adopted merge commit, preserve its merge ancestry because its resolution can contain changes absent from individual parent commits. Run the installer command again after integration. Restoring an older runtime does not merge source. The check preserves candidate worktrees, evaluations, and owner data. Setup repeats the sealed source check before and after graceful shutdown, so a newly adopted change cannot be lost between packaging and installation.

Set `ADA_DATA_DIR` when building against a different local installation. With no local installation, the check has nothing to integrate. Installed clients do not need Git to run or install updates.

**Compatible server/desktop modules** switch without changing the database schema. The original launcher loads the selected retained module. Later input and Stops stay in the current database.

**Complete engine packages** include Node, Electron, native dependencies and operational launchers in a separate version directory. Running executables are never overwritten. An external handoff worker waits for the prior coordinator to release ownership, starts the target suspended and validates readiness before work resumes. The open desktop saves its draft before changing executables.

Keep the original installed package available for old shortcuts and recovery. Initial shortcut routing remains a dependency. A failed desktop startup can fall back without endlessly relaunching.

## Schema changes

A complete package can carry a forward/reverse SQL migration. The host evaluates it against a fresh checkpoint, opens migrated/restored copies with the actual packaged runtimes and records exact schema identities. The migration worker repeats checks against current data under coordinator ownership. SQL changes, schema version and a receipt commit together.

Reversal must preserve current data, including data created after the upgrade. If a new column contains values the old schema cannot preserve, restoration is refused. Ada retains the current database and reports the recovery problem; it does not silently replace it with an older snapshot.

These checks verify retained values, structural compatibility and startup. Changed task behavior still requires its own evaluation. Tested fixtures cover an additive schema transition with the same Node/Electron versions; arbitrary future migrations and cross-version binaries need fresh evidence.
