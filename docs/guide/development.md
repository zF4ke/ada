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

## Set up artifact builders

```powershell
node scripts/setup-artifact-runtime.mjs
node scripts/setup-document-renderer.mjs
```

These explicit setup commands install managed open-source dependencies. They do not start a local model. Installed packages also ship the setup entry points so a server does not need this checkout merely to prepare artifact tools.

## Verify and release

Run checks appropriate to the change. `npm run typecheck` checks types; `npm run build` bundles the runtime and fixtures. Native UI and provider tests have separate scripts.

Use fake local servers for protocol tests. Never automatically load a local model or start LM Studio's daemon. See [AGENTS.md](../../AGENTS.md).

Commit before `npm run installer`. Packaging rejects a source mismatch and preserves adopted source. Follow [Versioning](../versioning.md) for release decisions.
