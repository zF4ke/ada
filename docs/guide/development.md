# Develop Ada

Read [CONTEXT.md](../../CONTEXT.md) for domain terms and [architecture decisions](../adr) for lasting design choices. Use the [quality standard](../quality.md) when deciding what a change must prove.

## Run from source

Use the Node version declared in `package.json`.

```powershell
npm run install:dependencies
npm run build
npm start
```

Retained data stays outside the repository. A developer session can set `ADA_DATA_DIR` to an isolated absolute directory. Do not point tests at the owner's live database.

## Find the code

| Location | Responsibility |
| --- | --- |
| `apps/desktop/src` | Native windows, IPC and presentation |
| `apps/desktop/src/renderer` | Chat, settings and working views |
| `apps/server/src/conversation` | Input handling and post-task answers |
| `apps/server/src/work` | Tasks, admission, tools and context |
| `apps/server/src/knowledge` | Sources, interpretations, retrieval and review |
| `apps/server/src/models`, `codex` | Model transport and native continuation |
| `apps/server/src/thread-history` | Saved T3 Code and Codex history |
| `apps/server/src/self-change` | Evaluation, packaging and adoption |
| `packages/protocol/src` | Shared contracts |
| `resources/prompts` | Bundled model instructions |
| `resources/skills` | Ada-owned workflow adapters and artifact renderer |
| `tests`, `scripts` | Fixtures, verification and packaging |

SQLite runs in a persistence worker. The renderer uses a narrow bridge and does not receive Node access or the API token.

## Trace one action

Follow its protocol type, schema, admission and adapter. Keep owner intent, task status and observed external effects separate.

Specialized tools load through `discover_tools`. Skill metadata loads before its body. Native providers carry proposals and continuation; Ada still validates and journals execution.

Large results retain exact task-history references. Test the recovery read after compaction rather than checking only that a summary exists.

Explicitly recovered evidence has a bounded working set of four bodies and 16 KiB. Context-only knowledge, coordination and runtime reads do not immediately age it out. Eight subsequent work groups can expire it. Older bodies retain exact retrieval identities, and omitted failed results keep a short diagnostic.

A temporary resource wait retains the pending native model session when authority and its tool proposal remain valid. Resource admission still serializes conflicting effects. Pause, Stop, completion and waits for owner input release the session.

Rebasing onto an unchanged verified runtime and engine reuses the existing proposal and workspaces. Matching source and retained evaluations preserve qualification. A changed base still requires a new candidate and fresh checks. The returned `reused` and `requiresEvaluation` values distinguish these cases.

Related owner tasks can link through structured `coordinateWith` references when created. Links validate task identity and revision and support messages in either direction. A link grants no execution or resumption authority.

## Compact an older task journal

Use this only for an installation affected by repeated working-context snapshots in task events. New events already use the compact format. Stop both Ada Desktop and Ada Server first. Keep enough free space for a full working copy plus the compact output.

```powershell
node scripts/compact-task-journal.mjs --data-dir "$env:LOCALAPPDATA\Ada" --apply
```

The command works on a copy, preserves original owner answers and verifies table contents, history cursors, integrity and foreign keys before replacing the database. It retains `ada.sqlite.before-journal-compaction` until you restart Ada and verify it works. Then reclaim that original copy with:

```powershell
node scripts/compact-task-journal.mjs --data-dir "$env:LOCALAPPDATA\Ada" --finalize
```

If interrupted, inspect `journal-compaction.json` and the retained original before restarting. Do not run in-place `VACUUM`: it can renumber implicit rowids used by history cursors. Ada's compact export verifies those mappings explicitly.

## Set up artifact builders

```powershell
node scripts/setup-artifact-runtime.mjs
node scripts/setup-document-renderer.mjs
```

These explicit setup commands install managed open-source dependencies. They do not start a local model. Installed packages also ship the setup entry points so a server does not need this checkout merely to prepare artifact tools.

## Verify and release

Run checks appropriate to the change. `npm run typecheck` checks types; `npm run build` bundles the runtime and fixtures. Native UI and provider tests have separate scripts.

Use fake local servers for protocol tests. Never automatically load a local model or start LM Studio's daemon. See [AGENTS.md](../../AGENTS.md).

Saved self-change evaluators run on a private Windows desktop, including their child processes. Missing isolation proof blocks execution. For an existing Node-based native UI check, run `node scripts/native-background-check.mjs <script> [arguments...]` from its candidate directory. The wrapper defaults to a two-minute timeout and releases its process tree on cancellation.

Private desktops preserve native window coordinates and rendering without taking the owner's foreground focus. Their work area excludes the owner's taskbar. Saved reports mark that scope and do not claim to verify the owner's desktop placement, global hotkeys or physical input. See [native background check evidence](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/research/native-background-check-2026-10-16.md).

Commit before `npm run installer`. Packaging rejects a source mismatch and preserves adopted source. Follow [Versioning](../versioning.md) for release decisions.
