# Versioning and release decisions

Ada uses `major.minor.patch`. The number describes the change; the verification report describes its quality.

## Before 1.0

| Release | Use it for | Example |
| --- | --- | --- |
| Patch, `0.7.1` | Fixes, tuning, wording and visual polish within the current feature set | Repair an import retry or a spacing defect |
| Minor, `0.8.0` | A substantial new capability or a changed workflow or contract | Add a new connector or redesign task execution |
| Prerelease, `0.8.0-rc.1` | A candidate that still needs release qualification | Exercise a new runtime before marking it latest |

Searchable dismissed-task history and stable toolbar actions are **0.9.2**, a patch within the existing task and conversation views. A docs-only edit would not require a release.

Storage retention, compact task events, recovered evidence, peer-task links and non-disruptive verification are **0.9.3** repairs to existing behavior. Existing journals use an explicit, verified offline compaction procedure; new events use the compact format immediately.

Dreaming row height, its identifying label and full database storage accounting are **0.9.4** fixes within the existing conversation and device views.

Sidebar visibility after startup and returning focus is a **0.9.5** repair to the existing native navigation lifecycle.

Encrypted retained storage with master-password recovery is **0.10.0**, a new storage and recovery contract. It also repairs desktop launch waits, screenshot delivery and Codex tool exposure. Encrypted whole-home migration remains excluded pending transfer qualification; ordinary paired knowledge sync remains supported.

Avoiding repeated permission propagation at startup is **0.10.1**, a patch to that release. The installed upgrade exposed the first-change timeout on a large existing data directory. Startup now verifies already-correct permissions and allows more time for the initial change. The installed desktop and server passed readiness checks; encryption activation still requires the owner's master password.

Read-only Discord access with selected message capture and encrypted whole-home moves are **0.11.0**, added connection and migration workflows. The release also adds resumable text-index catch-up and separates verified running-source inspection from a development checkout. Storage schema 22 adds only the text sweep cursor and has a tested reverse migration.

Scheduler waits, narrower long-task checks and contextual voice guidance are **0.11.1**, tuning existing monitoring and conversation behavior. Timed waits retain their deadline in task continuations without a schema change. The voice comparison is a small sample, not owner acceptance.

Persistent computer-use feedback and a labeled pointer target are **0.11.2**, repairing the indicator's lifetime between actions. The rounded status pill, variable typography and alpha-rendered glow are **0.11.3** visual refinements. Independent background input remains research, not a capability supplied by these patches.

Matching the indicator to the app's actual font fallback and centering the original logo by its stroked bounds are **0.11.4** corrections to that appearance.

A smaller 14px indicator mark, semibold text and an optical vertical offset are **0.11.6** visual refinements. This patch also removes full-history reads from routine maintenance and reply readiness, and lets tasks without change candidates bypass unrelated cleanup. The 0.11.5 candidate was withheld.

Fresh evidence after accepted screen input and bounded executable lookup are **0.11.7** performance fixes within the existing computer-use workflow. Input acceptance is retained before capture, and the old observation remains consumed when capture fails.

During 0.x, a minor release may change an unstable contract. Explain the change and provide a migration or recovery path. Preserve retained data and explicit Stop or deletion state.

## When 1.0 is justified

Make an explicit release decision. A date, a large feature list or a clean build is insufficient.

The core experience must repeatedly pass the [quality standard](quality.md): installation, model connection, ordinary conversation, useful task completion, context recovery, memory retrieval, cancellation and a source-preserving update. Supported configurations and remaining limits must be clear.

Use the representative task suite and real installed checks. Known failures that prevent normal completion need a fix or a clearly excluded configuration before 1.0.

After 1.0, incompatible public behavior or data contracts require a major release. Backward-compatible capabilities are minor releases; compatible fixes are patches.

## Release procedure

Exact source-quotation resolution, preserving screen observations across internal resource waits and Codex quota recovery are **0.11.8** fixes. They retain the existing evidence and native-input checks without a storage migration.

Actionable repair feedback for inactive task-coordination links is a **0.11.9** fix. It preserves the existing eligibility guard and uses the bounded semantic-repair path instead of repeatedly treating an invalid link as a revision race.

Personal source management, reviewed installer replacement and qualified native background workspaces are **0.12.0**, new update and interaction workflows. Replacement retains the previous release and adopted source for recovery. Merge requests prepare source for human review. The native workspace supports a bounded set of isolated applications and operations; it does not supply universal independent input.

**0.12.1** fixes Setup's source workflow with a separate update review window, detected-checkout onboarding, themed scrollbars, matching action buttons and a Setup-owned merge workspace that does not require an installed server.

1. Choose the version from the final scope. Update `package.json` and the lockfile together.
2. Complete the relevant tests and rendered checks. Record concrete limits.
3. Commit the source before packaging. The package records its commit and source hash.
4. Verify startup, replacement and data preservation. Confirm the installed identity after adoption.
5. Publish the installer, checksums and verification report with concise release notes.

Keep the README focused on current capabilities. Put version history in Releases, not a growing stack of "Earlier changes" sections.
