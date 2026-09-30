# Verification

## Current checks

The final 0.6.0 source run on 30 September 2026 passed all 390 tests, including the native Windows input test. Typecheck and build passed. Standards and specification reviews found no remaining blocking source defects after their corrections. Subsequent live checks exposed a stale-selection review loop; its repair has both activation and coordinator regression coverage.

| Area | Evidence |
| --- | --- |
| Long histories | 36 simulations passed across 100, 1,000 and 10,000 retained records. A real Electron test with 10,000 messages kept all three earlier-page anchors unchanged, capped rendered messages at 300 and preserved the draft across live arrivals. Packaged server snapshots stayed near 33 KB with startup near 1.1 seconds at all three sizes. See the [measurements](../research/2026-09-30-conversation-history.md). |
| Server management | Real Electron checks cover navigation, provider configuration, compact 740×540 layout, hover insets, Refresh without transfer, and confirmed Sync with exact server IDs. |
| Scheduled work | Twelve focused tests cover actual HTTP behavior, durable occurrences, time zones, recurrence, cancellation, source erasure and notification receipts. A 205-reminder backlog does not suppress later notifications. Real Electron checks cover editing, controls and unread pagination. |
| Knowledge sync | Two isolated servers reconcile revisions and assets, preserve concurrent changes, catch up after interruption and propagate deletion markers. Credentials and executable tasks remain local. |
| Memory retrieval | Exact Unicode passages, qualifications, evidence expansion and paged connections have regression coverage. A fresh 100-source meaning-search run indexed 116 segments and passed three retrieval cases. |
| Memory review | Paired live runs at 100, 1,000 and 10,000 records passed all 18 scope probes. Reviews finished autonomously, repaired processing receipts and preserved source hashes. Controls also passed. Reviews added 18, 19 and 22 calls, with unknown subscription cost. See the [measured comparison](../research/2026-09-30-memory-review.md). |
| Model selection | Fresh GPT-6.1-Sol acting-model and separate-assembler trials passed six long-source cases. Luna exposed invalid-selection output during comparison; failed attempts remain recorded. No assembler change is inferred from these small samples. |
| Self-change | Candidate evaluation, source identity, stale adoption rejection, rebase and schema reversal have source tests. Full installed-source acceptance has its own [runner](../testing/installed-self-change.md). |
| Packaging | SQLite, vector search and multi-page PDF extraction passed against the pruned release package. Final installer roles and runtime adoption are checked against the release package. |
| OpenCode boundary | Genuine 1.18.33 attempts exercised private read, bash, edit, webfetch and custom browser-tool dispatch. All were denied before effects. Normal responses, image reads, Ada proposals, continuation, cancellation and partial-process failure also passed. |
| Provider accounting | One live OpenRouter request cost $0.0000022. Generation metadata returned 404, then two confirming 200 reports across persisted retry delays and database reopen. Accounting settled without another inference request. The crash window was simulated; the provider responses were real. |

Automated examples use disposable data. Screenshots in the README use example devices and records. Model outputs vary between runs; reported timings and token usage describe those runs.

## Run the checks

```powershell
npm run typecheck
npm run build
node --test --test-concurrency=4 dist/tests/*.test.cjs
node dist/tests/simulate.cjs --long
node scripts/test-devices-ui.mjs
node scripts/test-schedules-ui.mjs
node scripts/test-memory-explorer.mjs
```

Native window and input checks run sequentially. Do not rebuild native helpers while a check is using them. Set `ADA_DATA_DIR` to disposable data and `ADA_TEST_PACKAGE` when testing the packaged desktop. See [development](development.md) and [installed self-change acceptance](../testing/installed-self-change.md).

## Limits of the evidence

- The laptop needs its own installation and pairing. Two local replicas do not prove that setup happened on another PC.
- Tailscale discovery lists PCs, including PCs without Ada. Pairing authorizes a specific Ada server.
- The OpenCode route uses a version-qualified before-execution hook. It remains experimental and is not an operating-system sandbox. See [ADR 0003](../adr/0003-opencode-cli-is-an-experimental-model-route.md).
- Live meaning-search verification does not establish every OpenRouter inference or late-accounting path. Serper requires a configured account key.
- Native checks on this Windows session do not certify every mixed-DPI arrangement, hardware sleep cycle, IME, screen reader or compositor.
- Automated accessibility checks and layout assertions do not replace the owner's visual judgment. The owner approved the updated server preview during this pass.

Open acceptance work stays in [GitHub Issues](https://github.com/zF4ke/ada/issues). A provider failure or missing external setup is reported as such.


