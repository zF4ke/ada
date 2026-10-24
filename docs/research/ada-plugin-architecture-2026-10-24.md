# Ada plugins and versioned source patches

Investigated 2026-10-24 through read-only source inspection and public primary documentation. This note proposes implementation contracts. It does not claim those contracts already exist. No owner data, credentials, external accounts or local models were accessed. No Ada process was started or stopped.

## Decision

Build an Ada plugin system that can add tools, connections, settings, views and visual themes, and can carry versioned patches to any Ada source. Ship Calendar and Discord as the first real feature plugins. Keep owner-authorized self-change unrestricted. A stable extension API reduces how often a plugin needs patches; it must not become a restriction on what the owner can change.

Use one package identity with several contribution types. Runtime contributions support normal additions without rewriting core. Source patches cover changes to behavior, layout or architecture that the contribution API cannot express. Both enter the same installed library and release composition. A package can contain both.

An upgrade composes a selected upstream source revision with the owner's selected plugin versions and retained changes in a separate candidate. Ada builds and checks that composition before adopting it. Compatible plugins should survive ordinary upgrades without a manual source merge. Arbitrary source edits cannot be guaranteed conflict-free or behaviorally compatible. A failed update must leave the current personal release usable and produce a concrete repair report.

This follows [ADR 0001](../adr/0001-local-runtime-and-revisioned-state.md), with the Node server owning task state independently of Electron, and [ADR 0002](../adr/0002-model-calls-and-delegated-execution.md), with Ada owning tool admission and effects. [ADR 0006](../adr/0006-personal-release-ownership.md) still applies. Client and server belong to one personal release; independently modified releases do not gain universal compatibility. A plugin API is a contract within supported Ada versions, not a promise to translate arbitrary personal protocols. No ADR reversal is needed for this proposal.

## What Ada already provides

| Existing code | Consequence for implementation |
| --- | --- |
| [work/tools.ts](../../apps/server/src/work/tools.ts) has fixed Calendar and Discord schemas, resource claims, dispatch and capture handling | Moving the settings card alone is insufficient. These contributions and their dispatch must come from a registry. |
| [http.ts](../../apps/server/src/http.ts) owns `/v1/models/calendar` and `/v1/models/discord` | Add a generic authenticated plugin command/state route. Keep compatibility adapters for pending old requests during migration. |
| [model-connection.tsx](../../apps/desktop/src/renderer/model-connection.tsx) imports both integrations directly | Render settings contributions from the selected composition. Core should know the settings host, not each integration. |
| [tool-catalog.ts](../../apps/server/src/work/tool-catalog.ts) defers named tool families | Extend the eligible catalog and family registry. Plugin installation must not imply tool authority. |
| [integration-guidance.ts](../../apps/server/src/work/integration-guidance.ts) imports fixed Google and Discord guidance | Resolve guidance by eligible exposed plugin tools, so compaction and resumed tasks retain the right guidance. |
| [work/skill-plugins.ts](../../apps/server/src/work/skill-plugins.ts), [mcp/installed.ts](../../apps/server/src/mcp/installed.ts) inspect external plugin metadata | These discover installed skills and MCP declarations. They are not an Ada feature plugin system, and inspection must continue to execute nothing. |
| [mcp/runtime.ts](../../apps/server/src/mcp/runtime.ts) owns persistent peers, cancellation, configuration fingerprints and uncertain recovery | Reuse these lifecycle ideas. An interrupted external operation must not replay merely because its plugin restarted. |
| [toolkit/manifest.ts](../../apps/server/src/toolkit/manifest.ts) validates action schemas and observable checks | Reuse strict manifest validation patterns. A personal program and an Ada plugin remain separate domain objects. |
| [self-change/candidates.ts](../../apps/server/src/self-change/candidates.ts) retains baseline/candidate source, criteria and evaluations | Compose plugins here rather than editing the installed application in place. |
| [self-change/releases.ts](../../apps/server/src/self-change/releases.ts), [engine-packages.ts](../../apps/server/src/self-change/engine-packages.ts) bind qualified source to sealed artifacts | Include plugin bytes and composition identity in qualification and sealing. Use the full engine path when desktop, native dependencies, Node or Electron changes. |
| [setup/source-preservation.ts](../../apps/desktop/src/setup/source-preservation.ts) checks selected sealed source before and after shutdown | Extend the review with the plugin composition. Do not bypass the check or add an uncoordinated active-plugin pointer. |
| [scripts/build.mjs](../../scripts/build.mjs) hashes selected source directories and creates explicit bundles | Hash manifest, lock and plugin sources too. Files outside the current include list would otherwise escape build identity. |

The existing [personal-source research](personal-forks-and-updates-2026-10-18.md) recommends merging customized branches. Plugins should replace that routine workflow for packaged customizations. Keep merge-based candidates for legacy source changes and owner work that has not been packaged.

## Lessons from maintained systems

VS Code separates manifest declarations from executable extension code. It runs extension hosts in locations appropriate to the extension. Borrow that separation and explicit host selection. VS Code deliberately excludes direct workbench DOM access from its stable API. Ada can offer stable settings, view and theme contracts while retaining source patches for deeper owner changes. [Extension manifest](https://code.visualstudio.com/api/references/extension-manifest), [extension host](https://code.visualstudio.com/api/advanced-topics/extension-host), [contribution points](https://code.visualstudio.com/api/references/contribution-points), [capabilities and restrictions](https://code.visualstudio.com/api/extension-capabilities/overview).

OpenCode plugins return hooks and can contribute tools. Its documented hooks run in sequence, and it supports local files and npm packages. Borrow explicit hook contracts and useful local development. Ada should resolve and cache exact dependencies during installation, with no package installation during ordinary startup. Directory enumeration and source precedence should not decide composition order. [OpenCode plugins](https://opencode.ai/docs/plugins/).

Vencord proves that plugins can carry patches which alter host behavior. Its patches locate compiled modules and replace code; its types include dependencies, start/stop methods, build ranges and restart requirements. Ada owns its TypeScript source, so source diffs applied before a checked build are preferable to regular expressions over bundled JavaScript. Borrow explicit compatibility, grouped failure handling and restart reporting. [Vencord patch guide](https://docs.vencord.dev/plugins/patches/), [plugin and patch types](https://raw.githubusercontent.com/Vendicated/Vencord/main/src/utils/types.ts).

`patch-package` retains dependency fixes as patch files, supports ordered patch sequences and documents failures during upgrades. Yarn keeps patches separate from original packages and applies them during fetching; its patches cannot alter dependency resolution. These are useful models for a retained patch artifact, not a complete Ada upgrade manager. Ada must resolve its dependency plan before building the resulting source. [patch-package](https://github.com/ds300/patch-package), [Yarn package patching](https://yarnpkg.com/features/patching).

esbuild plugins can resolve imports and supply loaded content. Use generated imports or explicit build aliases for declared replacement points. Do not use resolver order to decide competing replacements or conceal changes from source qualification. The assembled source and final output must remain inspectable. [esbuild plugins](https://esbuild.github.io/plugins/).

## Package and composition contracts

Define `AdaPluginManifestV1` in the protocol package with runtime validation in a plugin package module. Reject unknown authority-bearing fields and invalid schema versions. The example describes field relationships, not a final API spelling.

```json
{
  "format": 1,
  "id": "ada.google-calendar",
  "name": "Google Calendar and Tasks",
  "version": "1.0.0",
  "engines": { "ada": ">=0.16.0 <0.17.0", "pluginApi": "1" },
  "hosts": ["server", "desktop"],
  "entries": { "server": "server/index.mjs", "desktop": "desktop/index.mjs" },
  "dependencies": {},
  "conflicts": [],
  "after": [],
  "grants": ["google.calendar.read", "google.tasks.read"],
  "contributes": {
    "tools": "tools.json",
    "guidance": ["guidance/google.md"],
    "settings": "settings.json",
    "themes": []
  },
  "files": [{ "path": "server/index.mjs", "sha256": "...", "bytes": 1234 }]
}
```

Require a stable namespaced ID, SemVer version, display metadata, license, declared host placement and explicit supported Ada/API range. Entry and contribution paths must refer to inventoried package files. Separate runtime files, source files, checks and notices in the inventory. Native dependencies declare platform, architecture and ABI requirements. Do not load arbitrary `.node` binaries into Electron because a server dependency happened to work in standalone Node.

Keep installation receipts outside manifests. A receipt records origin kind, canonical source, exact Git commit or archive digest, manifest digest, acquisition time and publisher evidence if available. A mutable Git branch or catalog label is an update source, never the identity of installed bytes. The same ID/version arriving with different bytes is an explicit integrity conflict. Hashes prove byte identity, not publisher trust.

Maintain an immutable `PluginCompositionV1` containing upstream source identity, selected plugin IDs/versions/digests, enabled state, dependency order, patch identities, source dependency lock digest, generated source digest, API contract, protocol/schema compatibility and evaluator identity. Keep secrets outside it. Bind its digest to server and desktop build metadata and release manifests. A library setting can express the desired next state; the active release remains authoritative for what actually runs.

Resolve one version per plugin ID for the first implementation. Build a dependency graph using SemVer constraints. Hard dependencies must exist and be enabled. Optional dependencies are visible only if selected and compatible. Missing requirements and cycles block composition. Disabling a dependency reports the dependent packages and proposes disabling them together; never silently leave a dependent active.

Topologically sort dependencies first, then declared ordering edges, with plugin ID as the stable tie-breaker. Persist the resolved order. Reject cycles, duplicate public IDs, conflicting exclusive replacements and declared incompatible packages. Hook order is part of the contract and appears in diagnostics. An update changes none of these silently. Keep the first solver small and deterministic; report incompatible version requirements instead of choosing different versions on each host.

## Runtime, tools and grants

Implement a registry with immutable descriptors and lifecycle-owned registrations. It supplies tools, guidance, connection commands, settings, views, themes, hooks and startup diagnostics. `activate(context)` returns disposables; `deactivate(reason)` has bounded time to release resources. Every callback carries composition and plugin identity. Old callbacks cannot register contributions after disable or update.

Run ordinary server plugin code in an owned child process with a small versioned RPC protocol. A child process isolates hangs and crashes better than importing third-party code into the task coordinator. Do not call it a sandbox. A normal process running as the owner can still access that owner's files and network. Workers can share memory and their engine resource limits do not cover every allocation. These are availability tools, not proof that untrusted JavaScript lacks host authority. [Node worker documentation](https://nodejs.org/api/worker_threads.html).

Distinguish what Ada enforces through its APIs from trust in executable code. For managed plugins, the host brokers credentials, persistence, network and task operations through checked grants. An owner can authorize trusted native code and source patches with full host authority. The UI should describe that authority accurately. Avoid a nominal permission list which direct Node imports can bypass while claiming enforced isolation. No VM is required by this design.

Keep model proposals and operation admission in core. A plugin tool descriptor contains input/output schemas, discovery family, description, required grants, resource claims, effect/retry classification and handler identity. Bind each admitted attempt to plugin version, composition, arguments and authority. Check enablement and grants again before dispatch and before resumed effects. Resource claims must be resolved before execution, so Calendar write serialization and knowledge-import locks retain their present behavior.

A plugin returns observed success, failure, cancellation or uncertainty through Ada's result contract. It cannot bypass admission by asking another route's harness to run its tools. Preserve uncertain write handling and external read-back. A crash after dispatch records that an effect may have occurred and requires inspection before retry. Settings actions which change an external service need the same explicit effect handling even though they do not originate in a model proposal.

Extend `taskToolCatalog` with selected plugin families. Derive available descriptions from the current authority-eligible catalog. Retain discovered stable tool IDs across task restart, compaction and steering, resolving them against the active version. Removing a tool reports it unavailable; never rebind its old name to unrelated behavior. Preserve the existing Calendar and Discord names as migration aliases owned by their plugins. New tools should use namespaced internal IDs with a reversible provider-safe encoding.

Ship integration guidance with the package and expose its title/description before reading full instructions. Load relevant guidance only when its tools are eligible and exposed. Hash it with the package. Installed instructions can guide authorized work but cannot grant account access, tool authority or core patch rights. A changed tool/guidance catalog invalidates the disposable native inference session as required by ADR 0002.

On disable, stop accepting new calls, cancel owned work, close connections and listeners, and wait for release confirmation before reporting completion. Preserve pending/uncertain operations in the journal. Do not claim disable undid prior external effects. On unload failure, show the blocked state and require a controlled restart. Retain settings, credentials and data by default; deleting them is a separate action.

## UI and theme contributions

Start with declarative settings fields/actions, connection cards, navigation entries and semantic theme tokens. Core renders these through neighboring design-system components. Settings IDs are namespaced, typed, validated and versioned; password fields send secrets to the server credential broker without including them in normal settings state, tool arguments or diagnostics.

Allow compiled trusted renderer modules for richer views. Register them through a generated desktop entry, with error boundaries and disposal, rather than evaluating JavaScript fetched from a catalog. A plugin requiring desktop compilation uses the staged build and restart path. A restricted web view can serve independently rendered content with narrow message passing. Electron recommends context isolation, constrained navigation and validated IPC; retain those boundaries when adding plugin views. [Electron security guidance](https://www.electronjs.org/docs/latest/tutorial/security).

Themes should define token values, typography choices and packaged assets against a declared theme contract. Validate types and resolve asset paths within the package. Avoid remote fonts, script URLs or unrestricted network-loading CSS in a data-only theme. Enable one base theme, with explicit ordered overlays if supported later. A plugin that wants arbitrary CSS selectors or structural layout changes can carry a trusted renderer/source contribution. That path has a stronger compatibility requirement and checked rebuild, but remains available to the owner.

The library lists installed and available plugins, source, version, enabled/active/pending state, host, compatibility, requested grants and update status. Provide install from folder/archive, Git URL at a pinned revision, and catalog. Support update, enable, disable, uninstall, rollback, inspect files and repair. For source patches, a toggle stages a new composition and says a rebuild/restart is needed. Do not make a successful checkbox mean only that a desired-state file was saved.

## Source patches and staged upgrades

A source-patch contribution contains an ordered list of versioned patch files, target paths, expected input identity, output identity, required preceding patches and checks. It may modify any Ada source authorized by the owner, including coordinator, policy, UI, build or installer code. Package import safety protects paths outside the candidate, not a frozen list of core files the owner is forbidden to change.

Prefer ordinary full-index Git diffs against readable source. Preserve additions, deletions, file modes and rename evidence. Use strict checks in a disposable candidate. Git supports checking applicability and optional three-way application when original blob identities are available; its successful application does not verify behavior. Do not enable unsafe paths or partially apply a patch to the selected release. [Git apply](https://git-scm.com/docs/git-apply).

Offer explicit source replacements as build overlays where useful. Each replacement names one module/file, its expected base digest and replacement digest. Fail competing replacements unless an explicit composition package declares their integration. Do not silently let the last plugin overwrite the previous plugin's file. For overlapping diffs, retain order and expected intermediate hashes; an integration revision can declare and test that overlap. Non-overlapping text edits may still conflict semantically, so all compositions need behavioral checks.

The upgrade transaction should be:

1. Read selected source, active release and composition under a generation token. Resolve the desired upstream and plugin plan to immutable cached inputs. Show required builds, grant changes and incompatible packages before adoption.
2. Create an Ada-owned candidate from the exact upstream revision. Include retained legacy changes as explicit inputs. Assemble generated contribution registries and apply ordered patches. Resolve the dependency lock before any build. A package patch must not smuggle an unrecorded dependency graph change.
3. Retain input hashes, patch results, modified paths and composition hash. On a failed patch, produce base/current/proposed files and a repair workspace. Keep the current application selected. AI repair may propose a new plugin version with new checks; it must never silently rewrite installed immutable versions.
4. Build server and desktop from the same assembled source using the supported toolchain. Run baseline/candidate checks against disposable data and fake services. Verify expected contributions, startup and plugin lifecycle. Seal the resulting source, plugin files and artifacts. Recheck all inputs after probes which execute candidate code.
5. At a controlled handoff, quiesce work, retain a checkpoint and compare the active generation again. Adopt through the existing runtime or engine transaction. A stale candidate returns for rebase/recomposition instead of overwriting a newer owner change.
6. Verify actual startup identity and health before completing adoption. On failure, restore the prior release/composition selection through existing recovery. Retain repair evidence and keep a recovery entry point that does not activate the failed plugins.

Deterministic assembly means the same locked inputs produce the same source tree and composition identity. It does not imply Electron executables are byte-identical across machines unless that stronger property has been measured. A test pass proves the checked cases, not arbitrary patch correctness.

Plugin state migrations need the same care as core schema changes. Prefer plugin-owned versioned state through core persistence services. Declare forward and rollback compatibility. A code rollback must not replace the live database with an old snapshot and lose later facts or deletion markers. If a state migration prevents ordinary rollback, the plan must expose that before adoption and use the existing evaluated schema recovery contract.

## Packaging, installer and client/server behavior

Store immutable acquired packages in an Ada data-directory plugin store, separate from the installed executable folder, repository and owner knowledge. Retain current, previous and pending composition inputs under cleanup protection. Mutable local development folders are watched only in explicit development mode and are copied to immutable staging before qualification.

Archive import validates each path before extraction and again against the resolved destination. Reject absolute/drive/UNC paths, traversal, links or reparse points, device names, alternate data streams, case-colliding entries and duplicate normalized paths on Windows. Bound file count, compressed/uncompressed bytes and expansion ratio. Verify every inventoried file and reject undeclared executable files. Never execute npm lifecycle hooks or plugin code during library browsing or metadata validation. Acquiring dependencies or running a declared build is an explicit install/update phase with owned process execution.

Catalog entries point to versioned immutable artifacts and include compatibility, digest and publisher metadata. Catalog authenticity and artifact authenticity are separate checks. Offline local/archive installation works without a catalog or GitHub login. Git dependencies are pinned and acquired into managed storage, without rewriting remotes or branches in the owner's development checkout.

Bundle shipped Calendar and Discord packages with Setup. The installer offers to keep the selected plugin composition and changes, install a compatible prepared composition, or explicitly use the shared release while retaining previous source/packages for recovery. Copying executables must never erase the plugin store, protected credentials, settings or retained owner changes. Extend source-preservation review to include composition digest and desired-state generation, checked before and after shutdown. Do not infer plugin integration from an upstream ancestor commit alone.

A binary installer cannot rebuild arbitrary source patches offline unless it ships the required sources, packages and build toolchain. Support prebuilt compatible compositions and a complete offline build kit if that use case is required. Otherwise report missing cached dependencies before shutdown and preserve the current release. Installer recovery must not depend on an AI response, live model or external service. Bootstrap/manager recovery can select the last known release or disable optional runtime plugins without importing their code.

Both server and client advertise personal-release and composition identities plus the connection contract. A plugin declares whether it runs on server, desktop or both. A theme-only client contribution need not install on a separate server; a shared plugin protocol contribution must match its declared contract at both ends. A client-only install never claims to upgrade the connected server. Server upgrades run on that server under its existing authority. Pairing and knowledge replication confer no remote source administration rights.

## Migrate Calendar, Discord and existing personal changes

Place first-party integration packages under source paths already included in build hashing, or explicitly extend that hashing. Extract Calendar and Discord descriptors, handlers, settings, guidance, state commands and tests into those packages. Core retains reusable operation admission, credential protection, persistence/import services and UI hosts. Avoid a generic registry that still switches on `calendar` and `discord` internally.

Preserve current behavior during extraction. Calendar keeps separate Calendar/Tasks scopes, read-only and write grants, etags, timezone validation, write read-back and uncertain-result handling. Discord keeps its read-only request allowlist, input/response bounds, rate handling, redaction and evidence provenance. This is a packaging refactor, not permission to broaden either integration's external behavior. Existing [Calendar](../../tests/calendar-access.test.ts), [Calendar HTTP](../../tests/calendar-http.test.ts), [Discord](../../tests/discord.test.ts), [Discord integration](../../tests/discord-integration.test.ts) and [guidance](../../tests/task-guidance.test.ts) checks are useful migration acceptance cases.

Map existing protected credential files to stable plugin credential namespaces through an idempotent migration. Retain originals until the new protected copy and migration receipt verify. Disabling or removing the package must not delete them. Do not grant new Google write scopes or request a Discord token because package metadata changed. Keep service connection state distinct from plugin enablement.

Inventory adopted source changes through the existing sealed source inspection. Classify each as already upstream, represented by a plugin, or retained as a legacy source patch package. Keep provenance to its original commit and evaluation. Preserve a recoverable snapshot when ancestry is shallow or an exact change cannot be isolated. Do not subtract a change twice or claim that every historic commit is an independent reversible plugin. Later owner self-changes can be recorded directly as a new local patch package and version, with full core access and the same candidate evaluation.

## Acceptance gates and implementation order

Implement after adaptive recall is complete. A useful first deliverable must include live contribution wiring and extraction of Calendar/Discord, not only manifest types and a settings list.

| Gate | Required observable result |
| --- | --- |
| Package integrity | Traversal, links, case collisions, altered bytes, same-version substitution, oversize archives and mismatched manifest identity fail before code runs. |
| Resolution | Missing dependencies, disabled dependencies, cycles, incompatible version constraints and exclusive replacements produce stable reports. Reordered filesystem entries produce identical composition order and digest. |
| Real plugins | Disable Calendar and its tools, guidance and connection UI disappear from eligibility; Discord remains usable. Re-enable restores them without reconnecting or changing grants. Core contains no integration-specific dispatch branch. |
| Discovery continuity | A fake task discovers a plugin family, restarts/compacts and receives the same eligible tools and guidance. Removing or updating the plugin invalidates stale native inference sessions. |
| Effects | Revoked grants and stale composition generations prevent dispatch. Cancelled or crashed writes retain uncertainty and never replay. Locks prevent conflicting Calendar writes. |
| Lifecycle | Hanging activation, crash, late registration, unload failure and process loss do not hang the coordinator. Shutdown confirms release or reports an unresolved process. |
| Visual changes | A data theme changes real semantic tokens; a view/settings contribution renders at narrow and normal widths. Run the required Markdown/settings check after building desktop changes. |
| Patch power | A test patch changes actual core behavior and a renderer element outside existing contribution points. Disable rebuilds the clean composition and restores both behaviors. |
| Upgrade compatibility | A compatible upstream update retains plugin behavior. A changed patch base, missing symbol or conflicting overlay blocks adoption and retains the running release and repair inputs. |
| Atomic adoption | Interrupt staging, change active selection during evaluation, corrupt a probe artifact and simulate failed startup. No partial composition becomes active; previous source and selections remain recoverable. |
| Installer | Offline install with cached inputs works. Missing inputs fail before shutdown. A composition change between the two preservation checks rejects replacement. Reinstall preserves credentials and plugin versions. |
| Personal release | Client/server contract mismatch is explicit. Client-only install cannot change remote source. Safe recovery starts without executing the broken plugin. |
| Legacy migration | Adopted upstream-equivalent edits are not duplicated; retained changes survive conversion, failed conversion and rollback with provenance. |

Use fake Google/Discord/MCP services and disposable Git repositories/data directories. Do not call owner accounts, automatically load a local model, start inference, deploy or stop the installed Ada to make these tests pass.

The implementation sequence is registry/contracts and exact composition identity; bundled Calendar/Discord extraction; library/install/update/toggle UI; staged core patch assembly and qualification; installer preservation/offline recovery; then legacy adopted-change conversion. Check each step through behavior before adding more contribution types. Keep unrestricted self-change working throughout the migration.
