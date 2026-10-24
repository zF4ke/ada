# Ada extension and patch seams

Inspected on 2026-10-24 at commit `942c2bbe5791d3e7cf7f69394b7e8c9b945b967d`, version `0.15.11`. This is a source and test inventory. No models, application restarts, builds, or test executions were used for this note. Existing tests below describe assertions read in source, not new passing results.

## Decisions the implementation must preserve

`CONTEXT.md` distinguishes installed skills, personal toolkit programs, admitted operations, paired devices, and personal releases. An extension package should identify which of those abilities it supplies. A package does not gain owner authority by being installed.

ADR 0006 owns client and server as one personal release. Arbitrary modified clients connecting to independently modified shared servers are unsupported. A versioned plugin or patch lock belongs to that personal release. Server-owned integrations execute on the server host. A theme belongs to each desktop's preferences. Pairing must not silently grant source administration. A proposal for remote patch deployment would require revisiting ADR 0006.

Retain Calendar reads and writes, Google Tasks, Discord read and selected-message capture, existing MCP tools, installed skills, toolkit programs, source inspection, evaluation, runtime restoration, engine restoration, and installer source protection. A generic plugin screen cannot substitute for those operations.

## Existing extension mechanisms

| Mechanism | Current owner and interface | Changes needed |
| --- | --- | --- |
| MCP plugins | `apps/server/src/mcp/discovery.ts`, `pluginMcp`, `readMcpConfiguration`; data-home `mcp.json` version 1 supports explicit `servers` and `plugins` with absolute local paths and `enabled` | Add an Ada package registry with stable package identity, exact versions and content hashes, local/Git/catalog provenance, dependency resolution, installation receipts, and enable state. Preserve portable and legacy MCP import. |
| Installed plugin inventory | `mcp/installed.ts`, `installedMcpPlugins` reads three Codex cache families; `work/skill-plugins.ts`, `codexPluginSkillRoots` reads only bundled and primary-runtime families | Keep cache discovery passive. Reconcile different manifest/version selection and cache-family policies before creating another scanner. Current scanners supply different data and are not proven redundant. |
| Plugin runtime | `mcp/runtime.ts`, `McpRuntime.execute`, task-scoped persistent sessions and process ownership | Resolve exact enabled package versions at admission and dispatch, attach package identity to receipts, cancel by package across tasks, retain safe restart reconciliation. |
| Skills | `work/skills.ts`, `skill-metadata.ts`, `skill-plugins.ts`; `list_skills` and `read_skill` in `work/tools.ts` | Connect package-provided skill roots to the registry. Keep metadata discovery separate from reading instruction bodies and execution authority. |
| Personal toolkit | `toolkit/manifest.ts`, `store.ts`, `programs.ts`, `runs.ts`; protocol `toolkit.ts` | Preserve immutable releases, action schemas, observable checks, state/revision contracts and direct owner action tasks. A toolkit program is already a versioned program mechanism, but it does not change core behavior or provide the complete requested plugin lifecycle. |
| Core source changes | `self-change/candidates.ts`, `releases.ts`, `engine-packages.ts`, `host.ts`, `engine-host.ts`; protocol `self-change.ts` | Add named patch packages and their ordered applied state to candidate preparation, qualification, sealed release metadata, adoption and restoration. Keep arbitrary core patches possible through the evaluated source path. |

There is no Ada plugin library, Git/catalog installer, theme package selector, or named core-patch manager in the inspected routes and UI. The existing `plugins` tool family is MCP discovery/calling, not the requested library.

## Calendar and Discord extraction

Both are core integrations today. They have the following explicit dependencies.

| Area | Paths and interfaces |
| --- | --- |
| Provider contracts | `packages/protocol/src/google-calendar.ts`, `discord.ts`; `AdaBridge.googleCalendar` and `AdaBridge.discord` in `packages/protocol/src/index.ts` |
| HTTP | `apps/server/src/http.ts`, GET/POST `/v1/models/calendar` and `/v1/models/discord`; direct imports of `googleCalendar`, `discordConnection`, and provider errors |
| Desktop bridge | `apps/desktop/src/preload.ts`, `main.ts`, `calendar-connection.ts`; `ada:google-calendar`, `ada:discord`, `ConversationClient.modelRequest` |
| Settings | `renderer/model-connection.tsx` directly renders `GoogleCalendarSettings` and `DiscordConnection`; provider components and their styles/brand icons |
| Tool schemas and dispatch | `apps/server/src/work/tools.ts` contains six Calendar/Tasks tools, `discord_read`, `capture_discord_messages`, provider maps, validators, resource keys and execution branches |
| Discovery and prompts | `work/tool-catalog.ts` hard-codes `google` and `discord` families; `work/integration-guidance.ts` imports `resources/prompts/integrations/google.md` and `discord.md` |
| Durable work | `work/coordinator.ts` knows uncertain Google writes and interrupted Discord capture by adapter name; `work/operation-policy.ts` names standalone writes/imports; `work/progress-labels.ts` owns displayed action labels |
| File imports | `work/discord-import.ts`, `prepare_discord_import` in tools and coordinator; this handles saved DiscordChatExporter files separately from the connected account |

The plugin contribution contract needs tool schemas, discovery descriptions, instruction text, validation/resource preparation, execution, cancellation, restart recovery, Settings content, and state notifications. Merely moving provider implementation files behind `enabled` leaves hard-coded tool names and recovery behavior scattered through core.

Keep saved Discord export preparation usable independently of the live Discord connection. It has file-retention and import behavior rather than a network credential dependency.

`GoogleCalendar` in `work/google-calendar.ts` retains Desktop OAuth client configuration, access/refresh tokens, expiry and actual granted scopes in `google-calendar.dpapi`. It uses loopback callback validation and PKCE. Calendar and Tasks have separate API/access status. Read/write upgrades and downgrades explicitly request scopes. Legacy Calendar-only grants remain readable while Tasks reports permission-needed. Writes validate dates and fields through `google-write.ts`, check ETags, send once, and verify the resulting remote resource. `GoogleWriteUncertain` requires inspection before another write. Preserve those distinctions in the plugin credential migration.

`DiscordConnection` in `work/discord.ts` stores `discord.credentials.dpapi`, uses a durable `.disabled` marker while changing credentials, rejects bot accounts, serializes requests, tracks rate-limit buckets, redacts token-bearing results, and combines task cancellation with a connection session signal. `reset` increments a generation and aborts the previous session. Disconnect therefore cancels queued and active reads. Selected-message capture preserves source identity and imported-evidence status. None of these operations can send Discord messages.

MCP credentials use `${credential:name}` and environment references through `mcp/credentials.ts`, with encrypted `mcp.credentials.dpapi`. References resolve at connection time and metadata omits values. Its credential names are global to the home, not scoped to a package identity. New package grants and credentials need separate storage contracts. An enable switch is not the same as OAuth scopes, a stored secret, or owner authorization for a task action.

## Persistent operations and disabling a plugin

`packages/protocol/src/work.ts` defines `OperationRequest`, `WorkAttempt`, `AttemptObservation` and resource claims. `work/store.ts` records admission, `markSent`, observation and release. `work/coordinator.ts` validates current context, prepares resources, admits an adapter request, then dispatches. `markSent` checks task revision/generation and context. `work/tools.ts` injects authorize callbacks and owns runtime cleanup. Existing attempts persist adapter names and arguments; they have no exact plugin release or grant revision field.

`McpRuntime.execute` rereads configuration and rejects disabled servers before selecting a session. Session fingerprints include server configuration. Changed configuration tears down that task's old session on its next call. However, there is no registry mutation event or package-wide cancellation operation. Editing `mcp.json` does not abort a call already inside `peer.call`. A disabled-server rejection calls `closeTask`, which also closes that task's other MCP sessions. This is too broad for a package-specific toggle and too late for immediate disabling.

The implementation should make disabling durable first, reject new admission/dispatch, then abort every active operation/session for that exact package and observe cleanup. A sent external write remains potentially applied even if cancellation succeeds. Unconfirmed cleanup must retain `released=false` and block conflicting actions. Recovery must use the admitted package version, never dispatch the same adapter name through a replacement version automatically. Keep historical results readable after uninstall. Removing tools from the next model request alone does not enforce this contract.

Existing safeguards worth retaining include `McpRuntime.recover` probing process release without replaying calls, `effectMayHaveOccurred` on dispatched failures, `finish_task`/`wait_for_update` rejecting active MCP work, and task cleanup via `retainOnly`, `closeTask`, and `WorkTools.cancelRuntimeTask`.

## UI routing and themes

The main renderer uses `window.ada` from `preload.ts`, typed by `AdaBridge`. Pinned panels have the smaller `window.adaPanel` bridge in `pinned-preload.ts`. Navigation and artifact windows have separate preloads. A new plugin manager route must be registered in the intended window's typed bridge, preload and main-process IPC. Avoid a renderer component that assumes all windows expose `window.ada`.

Toolkit HTML is an existing reusable constrained view mechanism. `toolkit-views.ts` serves per-owner `ada-toolkit` URLs with sandbox/CSP, no Electron bridge and no network. `renderer/toolkit-view.tsx` accepts messages only from its iframe's window, checks protocol/action/revision/id, and delegates actions through an injected bridge. It forwards a selected set of computed theme tokens in `ada:state`. A plugin Settings view should use a similarly explicit bridge with registry-owned actions and credential input handling. Do not expose unrestricted IPC or source administration to package HTML.

Themes are compiled CSS today. `renderer/design-system/tokens.css` owns color, typography, size and motion tokens; `renderer/style.css` imports it. `apps/desktop/src/material.ts` forces native dark mode and separately controls acrylic/opaque backgrounds. `LocalState` in protocol `index.ts` has no theme choice. Add a validated theme contribution format, desktop-local selection, fallback/default handling, and native material coordination. Exported toolkit theme state must update after selection. Setup has its own stylesheet and copied switch component, and manager/pinned windows reuse renderer code through different boot paths. Verify all those windows before claiming a theme applies throughout Ada.

Any UI implementation must read `docs/design/design-system.md` and `personal-ui`, inspect computed typography at narrow and normal widths, then run the documented Markdown/Settings checks after building.

## Updates, adoption and recovery

`self-change/candidates.ts` prepares baseline/candidate worktrees from the running source commit, seals evaluator identity and source fingerprints, keeps baseline failures, commits qualification and stages only the unchanged evaluated candidate. `rebase` either reuses an unchanged base or copies the entire draft as a binary patch into a fresh candidate using `git apply --3way --index`. Conflicts remain explicit. There is no named patch list or dependency/order resolver.

`self-change/release-source.ts`, `requireIntegratedSource`, protects packaging on the build PC. It requires adopted source ancestry or equivalent non-merge patches. An adopted merge commit needs preserved ancestry. `scripts/package.mjs` binds `source-integration.json` to the packaged runtime commit and records supported commits. `setup/source-preservation.ts` checks selected runtime and engine seals against that evidence before shutdown and again after shutdown. Explicit replacement accepts only the exact inspected review, including selected release identities. It does not bypass malformed seals.

`setup/install.ts` stages a complete app directory, retains unselected components, swaps directories with rollback if the swap fails, checks storage/schema compatibility, then updates runtime/engine selections and installation records. Failures after file replacement are a separate recovery boundary because several metadata writes follow the directory swap. A post-shutdown compatibility rejection can leave the preserved server stopped. Opening the preserved desktop starts it again, as the installer-source-preservation research note records.

The current merge flow is a model task, not a deterministic package update. `setup/merge.ts` verifies and retains incoming source and a stable request identity. `setup/merge-runner.ts` runs an owned isolated merge server/client. `setup-merge-home.ts` copies model preferences and OpenRouter/Zen keys, without copying or migrating owner knowledge. `setup/merge-task.ts` resumes a retained waiting/failed/stopped task with the current selected model. `resources/prompts/update-merge.md` tells it to inspect sealed owner source read-only, merge into an isolated candidate, evaluate both components and leave an installer for review. It explicitly forbids adoption under that request.

`main.ts` also exposes a personal-source update action that submits this prompt to the normal conversation. `self-change/personal-source.ts` stores local/manual/GitHub CLI source settings. The desktop rejects source management on client-only installations. A repository URL alone grants no publication or remote-host source authority.

Fragility to address with package/patch locks:

- Two independent customizations become sibling source candidates. A stale adoption is rejected; the later task must rebase, reevaluate and rebuild. A successful textual merge does not establish combined behavior.
- Theme edits, integration edits and core behavior edits currently share the same source workflow and can conflict in central files such as tools, HTTP routing, preload, Settings and tokens.
- The installer knows source commits, not the requested set of enabled plugins, exact package releases, grant revisions or patch order. It cannot explain which extension blocks an upgrade or reconstruct the owner's intended set from those identities alone.
- A source package built without current adopted changes is rejected. Equivalent cherry-picks cannot prove preservation of adopted merge commits. Missing source/evaluator evidence correctly stops recovery but needs an actionable library/patch UI.
- Copying only a new registry file will not preserve runtime ownership. Sealed candidate metadata, installed source bundles, source integration evidence, old-version restoration and external package storage all need the same validated lock identity.
- Home migration uses a fixed file allowlist in `home-migration.ts`. Its roots include workspaces, releases and development checkout, but not `plugins`, `mcp.json`, a theme registry or a future patch store. Credentials are listed for reconnect guidance rather than portably transferring DPAPI secrets. Add explicit portable package/patch state and keep host-bound credentials separate.

Runtime release switching in `self-change/host.ts` uses checkpoints, provisional selection, safe task boundaries and prior-runtime fallback. Engine switching spans `engine-host.ts`, `engine-handoff.ts`, `engine-startup.ts`, executable probes and desktop bootstrap. `schema-migrations.ts` can qualify reversible schema changes with preserved data/receipts; ordinary runtime switching rejects schema changes. Use these existing mechanisms for patch deployment. Do not replace recovery with an untracked checkout reset or overwrite the retained database with an older snapshot after the owner has produced newer data.

## Tests to preserve and extend

Read coverage includes `tests/mcp.test.ts`, `mcp-protocol.test.ts`, `mcp-images.test.ts`, `skill-plugins.test.ts`, `google-write.test.ts`, `calendar-access.test.ts`, `calendar-http.test.ts`, `discord-integration.test.ts`, `toolkit.test.ts`, `self-change.test.ts`, `self-change-commits.test.ts`, `source-preservation.test.ts`, `release-source.test.ts`, `setup-merge.test.ts`, `setup-merge-home.test.ts`, `installation.test.ts`, and `engine-handoff.test.ts`. Some native tests skip outside Windows. Build scripts also register separate desktop, installer and installed self-change checks.

New meaningful cases should cover local/Git/catalog packages sharing one locked identity; corrupt or escaping manifests; exact-version activation; grant changes and secret migration; Calendar and Discord migration retaining their state; disable before admission, between admission/dispatch and after dispatch; all-task package cancellation; restart with removed/upgraded plugins; patch ordering and conflicting upstream updates; source/lock mismatch rejection; rollback after adoption failure; themes across main/pinned/manager windows; setup preserving an unselected component and the same extension lock.

Use fake service servers and process fixtures. Follow `AGENTS.md`: do not load models, start real local inference, enable JIT loading, or restart the owner's app as part of checks.

## Audit inventory and ownership candidates

`rg --files` at this snapshot found 508 `.ts`/`.tsx` files under apps/packages and 212 `.test.ts` files under tests. Directory counts include source and other assets. Nonblank line counts below use text extensions `.ts`, `.tsx`, `.js`, `.mjs`, `.css`, `.sql`, `.md`, `.cs`, `.cpp`, `.c`, `.h`, `.html`, `.json`.

| Directory | Files | Nonblank text lines |
| --- | ---: | ---: |
| `apps/server/src` | 325 | 24,293 |
| `apps/desktop/src` | 214 | 10,199 |
| `packages/protocol/src` | 44 | 1,236 |
| `packages/security/src` | 6 | 335 |
| `scripts` | 154 | 12,321 |
| `tests` | 233 | 26,870 |
| `resources/prompts` | 40 | 313 |

Review these areas for duplicate ownership. None is established dead code by this inventory:

- MCP plugin inventory and installed-skill inventory independently parse manifests and select cache versions. They differ intentionally today, so consolidation needs behavior tests.
- Toolkit programs, external projects, MCP plugins and core self-change each retain independent identity, launch, status and cleanup logic. Preserve their distinct authority and execution contracts while sharing package inventory where useful.
- Runtime releases and complete engine releases overlap in source/selection protection but deploy different things. Setup, server host and desktop bootstrap each read those identities. A lock parser should have one owner used by all three.
- Main, pinned, manager, artifact, navigation and setup preloads have separate allowed capabilities. Look for missing routes and stale duplicated type declarations before removing any bridge method.
- `scripts/build.mjs` manually copies migration files into server/test outputs and separately declares many fixture/worker entry points. Files unreferenced by TypeScript imports may still be executable build entry points. `scripts/package.mjs` copies manager assets and includes dynamically launched workers.
- Protocol types, hard-coded tool schemas, tool reference JSON and prompt guidance describe some of the same provider behavior. Trace generation through `scripts/export-tool-reference.ts` before treating generated reference files as stale manual duplicates.
- Build/package output cleanup is deliberate. Stale generated modules and source maps must not survive a rebuild. A later audit must distinguish generated artifacts from source and trace dynamic imports, worker launches, Electron preloads, manifest entries and packaging copies before deleting files.

The separate adaptive-recall work is outside this note's implementation scope.
