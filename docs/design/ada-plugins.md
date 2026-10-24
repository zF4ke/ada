# Ada plugins and source patches

Implementation contract for Ada 0.16.0, 24 October 2026. Read the [plugin guide](../guide/plugins.md) for current behavior and the [review report](../testing/plugin-review.md) for independent review scope. The [research](../research/ada-plugin-architecture-2026-10-24.md), [original-code inventory](../research/ada-extension-seams-2026-10-24.md) and [ADR 0007](../adr/0007-plugins-and-source-patch-compositions.md) explain the alternatives and tradeoffs. The published release verification record identifies completed runtime and update checks.

## What the owner can do

Install a plugin from a local package, a pinned Git source or a catalog. Inspect its origin, exact version, requested access and update requirements before enabling it. Browse installed and available packages in one library, filter by integrations, themes and patches, and keep disabled versions for recovery. Calendar and Discord use this same mechanism and retain their existing capabilities and account grants.

A plugin can supply tools, task guidance, connection settings, views, theme tokens, skills and lifecycle hooks. It can also supply an ordinary source patch which changes any Ada source, including the coordinator, renderer, policy, installer or build. The owner keeps unrestricted evaluated self-change. Supported contributions reduce how often that power requires editing shared files.

Changes that only affect runtime contributions or theme data can apply without rebuilding Ada. A source patch or compiled renderer change prepares a new personal release. The library distinguishes selected changes, preparation progress, the active composition, blocked changes and restart requirements. Saving a checkbox never claims that unbuilt code is already running.

## Package identity and installation

The manifest has a format version, namespaced ID, SemVer version, display metadata, license, supported Ada and plugin API ranges, host placement, dependencies, conflicts, ordering, grants and typed contributions. Every executable, contribution and patch references inventoried bytes with a size and SHA-256 digest. Package receipts record acquisition source, exact Git revision or archive digest and manifest digest outside the manifest. Reusing an ID and version for different bytes is an integrity conflict.

Copy local development inputs into immutable managed storage before qualification. Git sources resolve to an exact commit. Catalog labels are discovery pointers; the resolved artifact and digest identify installation. Browsing and validating metadata do not execute package code, install dependencies or run package scripts. Acquisition and declared build steps have owned processes and visible progress. Offline local installation and previously cached inputs work without a catalog or model.

Validate paths, inventory, file counts and byte limits before accepting packages. Reject traversal, absolute paths, links and reparse points, Windows device names and alternate streams, duplicate or case-colliding entries, undeclared executable files and changed bytes. Keep the library outside executable replacement directories. Cleanup protects active, previous and pending inputs.

## Resolution and lifecycle

Resolve one exact version per ID. Hard dependencies must be present, enabled and compatible. Sort dependency and declared ordering edges deterministically with ID as the tie-breaker. Reject cycles, incompatible requirements and competing exclusive replacements. Disabling a dependency reports the affected dependents and offers one explicit combined change.

Registrations belong to an immutable package generation. Late callbacks from stopped generations cannot register or dispatch. Activation, shutdown and calls have bounded time and cancellation. Run ordinary executable plugins in owned child processes so a crash or hang does not block the coordinator. These processes are trusted owner code, not an OS sandbox. Describe that plainly in installation and development documentation.

The core owns operation admission, task authority, durable effects, protected credentials and resource claims. Dispatch checks the admitted plugin identity, current generation and grants. Disabling first rejects new work, then cancels active owned calls and sessions. Keep uncertain external effects until reconciled. Never retry an uncertain write through a newly installed version. Retain historical observations and owner data after disable or uninstall.

Each serializable tool descriptor declares its schema, discovery family, guidance files, grants, standalone requirement, effect classification, retry policy, progress label, preparation handler, execution handler and restart-recovery handler. Preparation validates arguments and returns resource claims before admission. The admitted request records the exact package digest, runtime generation, grant revision and compatible release digest. Generic coordinator logic handles those descriptors without provider-specific recovery branches.

Workers never open the live database. Narrow broker requests cover protected credentials, network access, retained imports and package-owned versioned state. Every broker call carries its binding and the host rejects stale or disabled bindings. Account configuration, OAuth, refresh and disconnect are typed actions with state revisions and explicit effects. They do not gain write authority merely by sharing an authenticated settings route.

Tool discovery, tool dispatch, account actions, settings, guidance and recovery all consult the same registry. A plugin's guidance loads when that plugin family is selected, rather than filling every prompt. Catalog changes invalidate incompatible native inference sessions and survive compaction/restart through the task's retained discovery state. Existing MCP and installed-skill discovery remain available and do not silently activate code from another application's cache.

## Real integration packages

Calendar and Discord own their provider descriptors, actions, schemas, validation, execution, guidance, account settings and recovery behavior. Core hosts generic contributions without switching on provider names. Keep reusable OAuth, credential protection, imports, durable operations and UI primitives in core where useful.

Calendar retains Calendar and Tasks access, explicit read/write scope changes, ETags, time-zone handling, write verification and uncertain-result handling. Discord retains its read-only allowlist, request limits, rate handling, token redaction and selected-message provenance. Saved Discord export import remains usable without connecting an account. Plugin migration does not expand external behavior or ask for new account scopes.

Adopt existing protected credentials through an idempotent namespace migration with a verified receipt. Retain originals until that copy verifies. Disable and uninstall preserve credentials unless the owner separately removes them. A connected account, an enabled plugin and authority for a task action remain distinct.

## Views and themes

Use a generic settings and view host with typed actions, explicit state revisions and no unrestricted Electron bridge. Safe declarative forms and sandboxed views cover ordinary packages. Trusted custom renderer code uses a staged compiled contribution or source patch. Do not evaluate downloaded catalog JavaScript in the main renderer.

Theme packages use validated semantic tokens and a desktop-local selection. Apply them to main, pinned and manager windows, coordinate native material and update toolkit theme state. Fall back to Ada's default when a selected theme is disabled or invalid. Keep text contrast and reduced-motion preferences intact.

Use the owner's personal-ui skill. Give integrations recognizable icons, retain brand colors where appropriate, and use restrained accent colors and transitions for state changes. Keep the shared font and consistent controls. Inspect actual typography and keyboard/focus behavior at narrow and normal widths. The library should explain a blocked update beside the package responsible rather than exposing an internal stack trace.

## Source patches, updates and repair

The build composition records exact upstream source, plugin manifests and bytes, dependency lock, resolved order, patch inputs, generated source, plugin API and client/server contracts. A patched build seals that identity into both artifacts and release metadata. Runtime selection records exact package digests, enabled state, grants revision, generation and compatible release digest. One compare-and-swap state transaction coordinates runtime selection, release adoption, rollback and installer preservation. Separate unrelated active-pointer files would permit partial updates.

Prepare a disposable candidate from the exact upstream assembly base. Record the currently running release separately as the evaluation baseline. Starting from already patched running source would retain a disabled patch or apply it twice. Apply full-index Git diffs in the resolved order with strict path checks and expected input identities. Preserve additions, removals, modes and rename evidence. Explicit file replacements require expected input and output hashes. Competing replacements fail unless an explicit integration revision resolves them. Never use partial patch application on the selected release.

Retain patch results and modified paths. Build both components, run required baseline and candidate checks, then seal the evaluated inputs and outputs. Recheck those seals and the active generation before adoption. Existing self-change, schema and engine transactions provide checkpoints, health checks and prior-release recovery. A failed startup restores the prior selection without replacing current owner facts with an old database snapshot.

Disable a patch by rebuilding the base with the remaining selected packages. A compatible upstream update keeps the selected behavior. A conflicting base, missing input or failed check leaves the working release selected and exposes base/current/proposed evidence in a repair workspace. AI repair can create a new package version for review using the configured model. Recovery and installation never require a live model, network or paid provider.

Keep legacy adopted changes as explicit composition inputs with source and evaluation provenance. Avoid duplicating changes already present upstream. If a precise patch cannot be isolated, retain the full recoverable source snapshot and describe the unresolved migration. Existing source merge remains available for unconverted work. New self-changes can become local patch packages without restricting which files Ada can change.

## Installer, migration and separate hosts

Setup bundles first-party packages and their sources, preserves the plugin store and desired state, and validates exact composition preservation before and after shutdown. It offers compatible prepared composition, retained working version with repair, or explicit shared-release replacement while keeping previous packages/source for recovery. No missing source guard is silently bypassed. Missing offline build inputs are reported before stopping the working app.

A client-only install does not update a remote server or infer remote source authority from pairing. Packages declare server, desktop or both. Shared protocol contributions verify the matching personal-release contract; a desktop-only theme can remain local. Extend home transfer to include portable plugin inputs, lock state and settings. Machine-bound account credentials still require reconnecting on a replacement PC.

Recovery can start the last working composition or a manager with optional runtime packages disabled without importing broken plugin code. Retain package state migrations and their rollback compatibility. A code rollback cannot silently discard newer plugin state or owner evidence.

## Acceptance evidence

Tests use fake services, disposable repositories and data homes. They must demonstrate package integrity and deterministic resolution, actual tools and settings disappearing on disable, credentials surviving re-enable, cancellation and uncertainty, crashes and late registrations, retained discovery, themes and views, real core and renderer patch behavior, disable/rebuild restoration, compatible and incompatible upgrades, stale-input rejection, interrupted adoption and recovery, offline installer preservation and legacy source migration.

Adaptive recall is validated before this implementation phase. After the complete plugin lifecycle, run a personal-ui pass and independent standards/spec reviews. Audit the final repository by domain for verified defects and dead code, fix findings, rerun appropriate checks, then publish and install one combined release with retained-data verification. A manager screen or manifest parser alone does not satisfy this contract.
