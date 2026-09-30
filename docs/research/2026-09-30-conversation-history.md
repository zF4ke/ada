# Conversation history measurements, September 2026

Issue #41's Windows checks used disposable stores of quiet, handled notes and the packaged 0.6.0 server from commit `6fc06a3`. The server returned the most recent 100 messages at every size. Three authenticated snapshot requests ran after health became available.

| Retained messages | Startup to health | Initial snapshot | Snapshot request times | Server working set |
| --- | --- | --- | --- | --- |
| 100 | 1,054 ms | 33,495 bytes | 5.8 / 4.2 / 3.4 ms | 235.5 MiB |
| 1,000 | 1,029 ms | 33,713 bytes | 4.3 / 2.5 / 3.1 ms | 235.5 MiB |
| 10,000 | 1,097 ms | 33,915 bytes | 5.8 / 2.7 / 2.4 ms | 237.8 MiB |

Working set is the actual server process's resident memory, including its runtime and native libraries. It excludes Electron. Startup includes process creation, database open and initial runtime setup. Other release checks were active on the same PC. These measurements describe this run and do not establish frozen hardware budgets.

A separate real Electron check at 10,000 retained messages loaded three earlier pages, kept all three visible anchors within two pixels, capped rendered messages at 300 and retained an unfinished draft across live arrivals. Clicking Latest returned to the recent 100 messages. Source tests cover reconnect, concurrent paging, dismissal, source inspection and deletion independently.

The local measurements are `artifacts/conversation-release-benchmark.json`. Native checks are reproducible with `scripts/test-conversation-ui.mjs` and `ADA_TEST_HISTORY_SIZE`; set `ADA_TEST_PACKAGE` to exercise release bytes. Paging bounds the initial response and rendered history. It does not delete retained evidence or guarantee constant total database storage.
