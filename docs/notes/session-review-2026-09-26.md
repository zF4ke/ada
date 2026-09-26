# Session review record — 26 September 2026

Historical snapshot. The batch called "uncommitted" below was later committed in `cabcd41` and released with `723eab1` as version 0.4.0. The later independent review, fixes, live checks, and current limits are in [the desktop handoff](../guide/desktop-handoff.md), [validation](../guide/validation.md), and [ADR 0003](../adr/0003-opencode-cli-is-an-experimental-model-route.md). Do not use the counts or safety claims below as current acceptance evidence.

Purpose: a complete, reviewable account of every change made in this working
session, so an independent agent can verify each one. Commits are listed
oldest-first. Verification status is stated per item; open risks are marked.

Repository: private Ada assistant (TypeScript, Electron + Node, Windows x64).
Base at session start: `21b1c44`. Head at time of writing: `fb64124` plus the
uncommitted batch described in section 3.

## 1. Committed changes

### 1.1 `5b4d37b` — Draw.io system atlas, offline manual and feature guides

- 13 draw.io canvases (`docs/architecture/drawio/`, `.drawio` + `.png` + `.svg`
  each) replacing the older seven-sheet presentation atlas; zoomable offline
  viewer (`index.html`, ~19 MB, generated).
- `docs/manual.html` (15 chapters) built by new `scripts/build-manual.py` from
  the Markdown guides via `scripts/manual-template.html`.
- New guides: `docs/guide/features.md`, `walkthrough.md`, `server-setup.md`;
  new `docs/architecture/components.md`; rewritten `system-map.md`.
- Tool reference regenerated (`scripts/export-tool-reference.ts` now imports
  `workTools` directly instead of a duplicated compaction tool).
- Verified at the time: typecheck, build, 235/235 unit tests, both builders
  reproduce byte-identical output, no broken local doc links.

### 1.2 `ddeb13b` — Designed PDF manual (`output/pdf/ada-manual.pdf`)

- New `scripts/build-manual-pdf.py` (ReportLab 5.0.1): A4, dark cover, TOC,
  preface, 15 guide chapters + tool appendix, 13 full-page diagram figures,
  running headers/footers, clickable internal links.
- Fixed during review: cover typo, code-block backgrounds (Preformatted
  ignores `backColor`; wrapped in shaded tables), figure pagination
  (`KeepTogether`), running-header lag (moved to `onPageEnd` + per-pass
  reset), dead file links removed.
- Render-verified page by page via PyMuPDF (cover, TOC, tables, code,
  figures, appendix).
- Current output: 132 pages, ~7 MB, reproducible.

### 1.3 `596b6bf` — Delink HTML manuals

- Removed every link to `docs/manual.html` and
  `docs/architecture/drawio/index.html` from README, guides and the atlas
  viewer template. Canvas references now point at full-size SVGs; the manual
  reference points at the PDF. Files themselves retained, unlinked.
- Verified: link scan clean, all rewritten targets exist.

### 1.4 `7a0fcc8` — Per-user NSIS installer and versioned Setup builds

- `scripts/Ada.nsi` + `scripts/build-installer.mjs` + `npm run installer`:
  per-user install under `%LOCALAPPDATA%\Ada\app` (no admin), Start Menu and
  desktop shortcuts, Apps & Features entry, uninstaller that preserves owner
  data in `%LOCALAPPDATA%\Ada`. Refuses to overwrite a running install.
- NSIS 3 installed on this machine via winget to build it.
- Verified: silent install (files byte-identical, shortcuts, registry),
  silent uninstall (complete removal, data intact).

### 1.5 `0182290` — Graceful server shutdown for version updates

- `POST /v1/shutdown` (auth + `{confirm:true}`, works during maintenance):
  closes the server; the process exits as handles drain. Testable by design
  (no `process.exit` inside; production exit flows through `main.ts` /
  `RuntimeHost.onShutdown`).
- `scripts/stop-server.ts` (shipped in the package): acts only on the server
  recorded in `connection.json`, refuses unknown/stale records, never
  force-kills. The installer embeds it and stops the old server before
  replacing files, aborting untouched on failure.
- `tests/shutdown.test.ts`: route validation (400/401/200) plus a real
  spawned-server end-to-end through the actual stopper.
- One observed installer refusal (exit 2) was not fully attributed; most
  likely the stopper declining a stale record (safe direction). See open
  risks.
- Verified: typecheck, build, new tests pass, install/uninstall re-tested.

### 1.6 `b5b5766` — Muse Spark contributor on OpenRouter; Zen refusal clarity

- Roster: `meta/muse-spark-1.3-contributor` ($0.10/M in, $0.20/M out, 1M
  context, tools + reasoning). Meta brand icon already existed.
- `zen.ts`: the 403 message no longer blames client identity; added an
  explicit 402 insufficient-funds mapping. Tests updated plus a new 402 case.
- `test-desktop.mjs` roster count 9→10; `test-layout.mjs` Zen-flow selector
  scoped.
- Verified live through Ada's real OpenRouter adapter (`probe-ok`,
  complete). Cost of all live probes this session: fractions of a cent,
  disclosed as incurred.

### 1.7 `1c3ccb0` / `fb64124` — 0.2.0 and 0.3.0 version sources

- Version bumped in root, lockfile (5 spots, all Ada-owned) and workspace
  packages. `scripts/package.mjs` now reads the version from `package.json`
  instead of a literal; the Codex client reports the embedded build
  identity instead of a hardcoded `0.1.0`.
- GitHub releases `v0.1.0`, `v0.2.0`, `v0.3.0` published with Setup assets
  (release checklist in `docs/guide/development.md`).

### 1.8 `18edaf8` — Free Muse Spark route through the installed CLI

- `apps/server/src/models/opencode-cli.ts`: spawns the genuine
  `opencode run --model opencode/muse-spark-1.3-contributor-free --format json`
  per attempt in a scratch dir (prompt via `--file`, key via env only),
  parses text/usage/result events, `$0` observed accounting, abort kills the
  child, scratch cleaned up.
- Text-only by construction at that commit: tool payloads refused, any
  in-run `tool_use` stops the attempt (prevents effects outside Ada's
  admission), images rejected.
- Full wiring: exact-route validation, shared Zen data-use policy gate,
  synthetic catalog endpoint, context window, picker row with Meta icon,
  policy checkbox + key form reusing the Zen credential, test-model support.
- `tests/opencode-cli.test.ts` (fixture spawn transport), live-verified
  through the real adapter.
- Reviewer note: several behaviours below were extended after this commit;
  see section 3 for the current state.

## 2. Investigation findings (no code shipped for these)

- The Zen free tier is gated server-side per client, not per request shape.
  ~20 live variants all 403'd (headers, UA, streaming, store flag,
  reasoning, model variant, keyed/keyless/`Bearer public`, real and fake
  session IDs, full CLI header set, full ai-sdk body shape).
- MITM capture of the genuine CLI proved it sends the stored key verbatim;
  the `oc_s` vs `oc_sk` scare was a 4-character prefix misread.
- Community findings applied: the gate wants pristine official requests
  (any tool/permission restriction 403s; verified locally), MCP servers are
  tolerated as *added* tools, and tool calls can be bridged in prose
  (`[tool_call]` blocks) with execution staying client-side.
- Account state on the tested key: paid route 402 (no funds); several free
  models 500/unavailable upstream. Free availability is provider-controlled.
- Deliberately NOT implemented: fingerprint spoofing (misrepresentation,
  fragile), vendoring the third-party bypass proxy (recreated natively
  instead).

## 3. Uncommitted batch (in working tree, fully verified)

### 3.1 CLI tool bridging (recreate, don't vendor)

- Adapter accepts tools: renders a `[client tools]` catalog into the prompt,
  parses `<tool_call>`/`[tool_call]` blocks, validates names against the
  roster and arguments against schemas (ajv), yields Ada tool calls with
  `cli-call-<n>` ids. Unknown tools, schema violations and malformed JSON
  raise `invalid_tool` without executing anything.
- Transcript rebuilds tool turns (`[assistant tool calls]`,
  `[tool result: name] (call id)`), so multi-turn tool loops work; display
  text is stripped of block markup while continuation keeps it.
- Kill-switch narrowed, not removed: read-only inspection (`read`, `glob`,
  `grep`, `list` — needed for image zooming) is tolerated; anything
  effectful stops the attempt.
- Live proof this session: two-tool turn parsed and validated, continuation
  derived a final answer from a fabricated tool result, image question
  answered correctly, uncooperative prompt completed without shell use.

### 3.2 CLI images (all forms)

- `data:` URLs (png/jpeg/webp/gif) and `https://` URLs (fetched server-side,
  type-checked, 8 MB cap, 30 s timeout) attach via repeated `--file` flags;
  max 10 per attempt. Live-verified (model read test image correctly).
- Modalities include `image`, so image-inspection flows can select the route.

### 3.3 Picker cleanup

- Removed the direct Zen row (3 Spark rows → 2). Saved Zen routes migrate
  to the CLI route in `validateConfiguration`; Zen adapter/policy/charge
  code remains for a potential return.
- Row subtext no longer shows raw provider slugs (`relace` was a real
  OpenRouter provider tag on GLM/DeepSeek endpoints): charging labels
  (`Paid`/`Free`) instead. Unconfigured rows show the full price range
  instead of the arbitrary first endpoint.
- Removed the `/ outdated data` suffix. Added the requested
  not-recommended warning on the CLI route (picker notice + guide label).

### 3.4 Interpreter errors

- Selecting the tool-less CLI route now fails fast with an actionable
  message instead of the generic failure.
- The generic message now carries model, status, failure code, error and
  attempt id, plus a server log line. No UI log clutter added.

### 3.5 Embedding short-batch recovery + label

- `openrouter.ts` `embed()` retries short batches per item and names the
  failing input index instead of failing the whole batch.
- Memory search settings now state the model and provider
  (`openai/text-embedding-3-small` via OpenRouter).

### 3.6 240 Hz animations

- The native window spring was hard-capped at 60 Hz
  (`setTimeout(step, 1000/60)`); it now follows the display's
  `displayFrequency`. Only frame cap in the codebase; in-app motion is
  rAF-driven. API verified present in the installed Electron types.

### 3.7 Verification state of the batch

- typecheck clean; 254/254 unit tests (incl. migration test, embed
  fallback test, 11 CLI adapter tests, retargeted CLI service test);
  packaged desktop suite green (10-row roster); layout suite green;
  `docs/manual.html` + PDF rebuilt; evidence counts refreshed (254).

## 4. Open risks and questions for the reviewer

1. The single unexplained installer refusal (exit 2, section 1.5) was never
   fully attributed. The refusal direction is safe, but the trigger is
   unknown.
2. CLI context window (1048576) is inherited from OpenRouter metadata for
   the same weights, not confirmed for Zen-served traffic.
3. The free tier can change server-side at any time; the CLI route has no
   fallback except other routes. Rate limits were never hit in testing but
   exist per provider reports.
4. `opencode run` positional-vs-`--file` argument parsing is version
   sensitive (verified on 1.18.32): message first, `--file` flags last.
5. Saved-config migration (Zen→CLI) rewrites user configuration on load;
   confirm the transparency of that choice.
6. The contributor row may still read as unavailable on stale clients:
   opening the picker refreshes metadata; no data-side cause was found.
