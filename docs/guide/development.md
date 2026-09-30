# Understand and change the implementation

[Guide index](../../README.md) · [Architecture atlas](../architecture/system-map.md) · [Tool schemas](tool-reference.md)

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

## Design a UI change

Follow [the written design system](../design/design-system.md). Reuse semantic tokens, accessible controls, spring/disclosure primitives and hooks. Keep the top composer and draft mounted. Use concise labels and optional details. Windows owns the outer edge, so do not add a second CSS perimeter radius.

Test real content at narrow and wide sizes, keyboard focus, reduced motion, disabled/error/loading states and direct resize. Test the detached rail and floating panels as native windows. An automated accessibility pass does not settle acrylic contrast, screen-reader usability or owner visual preference.

## Prompts

Read `resources/prompts/README.md` before changing reusable instructions. Put them in Markdown and import as text. Keep shared writing guidance in one file. Tool schemas and short tool descriptions remain next to their contracts. Source material passed to a model is task data, not a reusable system prompt.

## Verification commands

```powershell
npm run typecheck
npm run build
node --test --test-concurrency=4 dist/tests/*.test.cjs
$env:ADA_PACKAGE_DIR = 'release/Ada-verification'
node scripts/package.mjs
node scripts/test-desktop.mjs
node scripts/test-layout.mjs --accessibility --soak
node scripts/test-screen-sharing.mjs
node scripts/test-browser-handoff.mjs
node dist/tests/test-engine-package.cjs --schema --desktop
```

Use a separate verification package and disposable data. Do not replace a running owner's package to make a test pass. Native input/window tests run sequentially; otherwise one test can steal another's focus. Full builds must not rewrite native helpers while live tests use them.

`node dist/tests/simulate.cjs --long` runs authored deterministic histories. Live subscription examples:

```powershell
node dist/tests/simulate.cjs --live --model codex/gpt-6-astra --history 1000 --seed 4211
node dist/tests/evaluate-codex.cjs --live
node dist/tests/evaluate-codex-task.cjs --live --delegated-toolkit
```

Live flags spend the selected subscription allowance. No API fallback is implied. Keep each run's initial state, criteria, trace and results, including failures. See [validation status](validation.md) before generalizing from a passing fixture.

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

Setup stops a running server gracefully before replacing files and refuses when it cannot stop safely. Updates preserve owner data and candidate history. Setup rejects a downgrade that would replace a newer installation. Use evaluated runtime restoration when returning to an earlier compatible runtime; a checkpoint is a separate recovery operation.
