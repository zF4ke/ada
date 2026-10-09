# Understand and change the implementation

[Guide index](../README.md) | [Architecture atlas](../architecture/system-map.md) | [Tool schemas](tool-reference.md)

For a fresh clone or Codex thread on another PC, start with the [desktop handoff](desktop-handoff.md). It identifies the current route boundaries and review findings.

## Code ownership

| Location | Responsibility | Useful entry points |
| --- | --- | --- |
| `apps/desktop/src` | Native windows, local draft/outbox, IPC boundary and presentation | `main.ts`, `conversation.ts`, `presentation.ts` |
| `apps/desktop/src/renderer` | Conversation and working views | `main.tsx`, `design-system/`, `navigation.tsx` |
| `apps/server/src` | Local authenticated API and runtime lifetime | `main.ts`, `http.ts`, `runtime.ts`, `persistence.ts` |
| `apps/server/src/conversation` | Interpret original input into consequences | `interpreter.ts` |
| `apps/server/src/work` | Task scheduling, admission, history and adapters | `coordinator.ts`, `store.ts`, `tools.ts` |
| `apps/server/src/knowledge` | Canonical records, retrieval, processing and deletion | `store.ts`, `search.ts`, `indexer.ts`, `deletion.ts` |
| `apps/server/src/models` and `codex` | Model transport, accounting and supported subscription access | `service.ts`, `openrouter.ts`, `zen.ts`, `codex/proposal.ts` |
| `apps/server/src/toolkit` | Checked personal programs, state/actions and releases | `programs.ts`, `store.ts`, `tools.ts` |
| `apps/server/src/self-change` | Candidate evaluation and runtime/package handoff | `candidates.ts`, `host.ts`, `engine-host.ts`, `schema-migrations.ts` |
| `packages/protocol/src` | Shared commands, validation and result types | `index.ts`, `work.ts`, `knowledge.ts` |
| `resources/prompts` | Reusable model instructions | `README.md`, shared `writing.md` |
| `tests` and `scripts` | Behavioral fixtures, live evaluations and packaging | `build.mjs`, `simulate.ts`, `test-layout.mjs` |

SQLite work runs through a dedicated persistence worker. Electron does not load the native SQLite binding. The renderer gets a narrow bridge rather than Node or the local API token. Cross-module transactions commit related state and pending delivery obligations together.

## Trace one operation

Read the diagram for the behavior first. Follow the shared protocol type, the server handler, then the responsible module. For a task action, find its schema in `workTools`, `knowledgeTools` or `delegationTools`, its admission in `WorkCoordinator`, and the adapter that retains the result.

Keep owner intent, execution status and observed external effects separate. A task revision changes what is authorized; an attempt identity records one execution. Do not combine them into an ambiguous single status.

`CONTEXT.md` defines domain vocabulary. `docs/adr/` holds architectural decisions. Earlier planning schemas and illustrated proposals are design records; the current TypeScript, migrations, guide and acceptance evidence describe implemented behavior.

`work/tool-catalog.ts` separates core schemas from deferred families. `discover_tools` exposes exact specialized schemas without expanding authority, and the store retains discovery across restart. Codex's adapter registers those schemas in its supported `ada` namespace; default-namespace command names are reserved by Codex. OpenRouter, local and other transports keep their own native schema mapping. Do not replace Ada's validation or journal with a provider's built-in tool execution.

`work/process.ts` owns the Windows process tree. `work/shell-sessions.ts` retains yielded commands and task-scoped polling. The store preserves the original launch lease until terminal cleanup is proven, while the coordinator permits only recognized live-session continuation. `work/task-progress.ts` projects active tools and completed milestones separately. Context projection keeps exact live session identities and preserves full receipts for paged history. Model semantic repair and transport retry use separate policies.

For a defect, retain its real failed receipt before implementing a fix. Test the observable result, error correction, ownership and unchanged files, rather than only matching a tool name or successful exit. The [genuine Codex repair qualification](../research/codex-repair-qualification-2026-10-09.md) shows this path, including a failed baseline and a corrected completion request.

## Design a UI change

Read the owner's installed `personal-ui` guidance and the relevant frontend design skill, then follow [the written design system](../design/design-system.md). Apply the personal UI pass again after the implementation and inspect the real result. Reuse semantic tokens, accessible controls, spring/disclosure primitives and hooks. Keep the top composer and draft mounted. Use concise labels and optional details. Windows owns the outer edge, so do not add a second CSS perimeter radius.

Test real content at narrow and wide sizes, keyboard focus, reduced motion, disabled/error/loading states and direct resize. Test the detached rail and floating panels as native windows. An automated accessibility pass does not settle acrylic contrast, screen-reader usability or owner visual preference.

## Prompts

Read `resources/prompts/README.md` before changing reusable instructions. Put them in Markdown and import as text. Keep shared writing guidance in one file. Tool schemas and short tool descriptions remain next to their contracts. Source material passed to a model is task data, not a reusable system prompt.

## Installed skills

The skill library uses conventional `SKILL.md` packages. `list_skills` reads YAML names and descriptions, while `read_skill` reads a selected instruction or reference as UTF-8 text. Each entry has a distinct identity tied to its canonical directory and manifest contents. Two packages with the same name remain distinguishable. Updating a package or retargeting its link requires a fresh catalog identity.

With `project: null`, discovery checks the current task workspace and Ada's known source checkout. An explicit absolute project path checks that project's roots instead. Both modes also check the server account's global roots.

| Scope | Roots |
| --- | --- |
| Project | `.agents/skills`, `.codex/skills`, `.claude/skills` under the chosen project |
| Server account | `~/.agents/skills`, `~/.codex/skills`, `~/.claude/skills`, `~/.config/agents/skills` |
| Codex override | `CODEX_HOME/skills` when `CODEX_HOME` is set |
| Additional libraries | Absolute roots in `<Ada data directory>/skills.json` |

Optional configuration uses this shape:

```json
{"version":1,"roots":["C:/MySkills"]}
```

Discovery follows installed symlinks and junctions, deduplicates aliases, and searches up to three directory levels beneath each root. A discovered `SKILL.md` owns its subtree. Metadata must appear within its first 64 KiB. Discovery ignores `.git` and `node_modules`; it does not recurse through the user's profile. Malformed packages produce local errors without hiding valid packages. Configuration and installed files reload on the next explicit tool call, so no restart is needed.

`read_skill` accepts the exact catalog identity, a relative file path and a byte range. Start with `SKILL.md`, offset `0` and length `32768`; use the returned `nextOffset` for further chunks. Resolve a nested reference against the directory containing the referring file. Markdown, scripts and other valid UTF-8 resources can be read this way. References and their links must stay inside the selected skill. Binary resources return an error rather than replacement characters. Ada can copy an authorized image or document into its task workspace and inspect it with the corresponding tools. Shell execution retains normal host file access; this reference boundary does not turn the shell into a sandbox.

### Install through skills.sh

Run these commands on the server host, with a package and skill you chose:

```powershell
npx skills add <owner/repository> --list
npx skills add <owner/repository> --skill <skill-name> --global --agent codex --yes
npx skills list --global
```

The explicit `codex` target puts the package in a conventional directory that Ada already reads. Ada does not need to impersonate Codex or wrap its harness. Omit `--global` for a project installation. Default symlink installs and `--copy` installs both work. An installed Ada prepares its managed tools through `self_change_contract`. Its reported managed directory contains `toolchain/node.exe` and `toolchain/node_modules/npm/bin/npx-cli.js`; use those to run the same CLI when no system npm is available. The [official CLI documentation](https://skills.sh/docs/cli) and [Vercel's skills repository](https://github.com/vercel-labs/skills) describe selection, scope and agent options.

Skills stay on the execution server. Knowledge sync and home-server migration do not copy external skill installations or grant capabilities described in those files. Reinstall the chosen packages on a replacement host, or provide a configured library there.

## Verification commands

```powershell
npm run typecheck
npm run build
node --test --test-concurrency=1 dist/tests/*.test.cjs
$env:ADA_PACKAGE_DIR = 'release/Ada-verification'
node scripts/package.mjs
node scripts/test-desktop.mjs
node scripts/test-layout.mjs --accessibility --soak
node scripts/test-screen-sharing.mjs
node scripts/test-browser-handoff.mjs
node dist/tests/test-engine-package.cjs --schema --desktop
```

Use a separate verification package and disposable data. Do not replace a running owner's package to make a test pass. Run the full suite serially because toolkit recovery checks the actual native process helpers. Native input/window tests also run sequentially; otherwise one test can steal another's focus. Full builds must not rewrite native helpers while live tests use them.

Development UI launchers check `dist/desktop/main.cjs` before spawning Electron. A missing entry reports `npm run build` instead of opening an Electron missing-app dialog. This detects an absent entry, not stale compiled assets. Build before a UI check, and do not place the required build after a command whose failure prevents it from running.

Use fake servers for local-model protocol tests. Read loaded inventory only from an already running LM Studio server. Never load a local model, start its daemon, enable JIT loading or bypass the loaded-instance guard for a test. Deliberate subscription or cloud qualification uses disposable evidence, a stated diagnostic bound and retained failures; it is separate from the deterministic suite.

`node dist/tests/simulate.cjs --long` runs authored deterministic histories. Live subscription examples:

```powershell
node dist/tests/simulate.cjs --live --model codex/gpt-6-astra --history 1000 --seed 4211
node dist/tests/evaluate-codex.cjs --live
node dist/tests/evaluate-codex-task.cjs --live --delegated-toolkit
```

Live flags spend the selected subscription allowance. No API fallback is implied. Keep each run's initial state, criteria, trace and results, including failures. See [validation status](validation.md) before generalizing from a passing fixture.

## Measure memory scaling

Run `node dist/tests/benchmark-task-memory.cjs --records=1000,10000,100000` after building to check selective retrieval, required evidence and dispatch at increasing store sizes. The benchmark uses disposable synthetic stores and no inference. It retains its measured JSON in `tmp/evaluations`. Cold index construction is measured separately from warm query medians. Compare the same fixture and preserve failed runs before changing the policy.

## Rebuild the manual and diagrams

Markdown chapters remain the source for the reading document. Install `Markdown==3.8.2` for Python, then run `python scripts/build-manual-pdf.py` to regenerate `output/pdf/ada-manual.pdf`. The generator creates a cover, contents, cross-chapter links and full-width diagram canvases.

The [atlas rebuild instructions](../architecture/system-map.md#rebuild-and-maintain) cover native draw.io generation and rendering with draw.io Desktop. Update the feature directory, component reference and relevant diagram together when behavior changes. Inspect the generated document in a browser and verify its links; a successful generator exit does not prove a readable layout.

## Repository workflow

Track specs and remaining work in GitHub Issues. Read `docs/agents/issue-tracker.md` before operations. Commit verified increments so changes can be reverted. A source-code revert is different from data restore or reversing an external action.

## Cut a versioned release

1. Set the version in `package.json` and the lockfile. Record the change in the verification report.
2. Integrate every active adopted source commit into the release branch. The installer gate identifies missing commits and rejects a dirty checkout. See [self-change recovery](recovery.md).
3. Run `npm run typecheck`, `npm test`, `npm run test:desktop` and `npm run test:layout`. Commit the verified source and documentation.
4. Run `npm run installer`. Install NSIS 3 with `winget install NSIS.NSIS` first if needed. This rebuilds from the committed source and produces unsigned `release/Ada-Setup-<version>.exe`.
5. Test a fresh install, component updates and an uninstall on a spare data directory. Run the [installed self-change check](../testing/installed-self-change.md) against the same committed package. Keep acceptance data separate from owner data.
6. Push the source and publish the installer with `gh release create v<version> --title "Ada <version>" --notes-file <release-notes.md> release/Ada-Setup-<version>.exe`.

Setup stops a running server gracefully before replacing files and refuses when it cannot stop safely. Its source-preservation gate verifies adopted runtime and engine commits before the replaceable app directory changes. A dirty managed checkout is preserved outside that directory instead of being overwritten during source bootstrap. Updates retain owner data, evaluator history and protected source provenance. Disposable candidate cleanup is a separate idle policy described in [Recovery](recovery.md). Setup rejects a downgrade that would replace a newer installation. Use evaluated runtime restoration when returning to an earlier compatible runtime; a checkpoint is a separate recovery operation.
