# Resumable text-index catch-up

Issue [#48](https://github.com/zF4ke/ada/issues/48) covered the persistence worker blocking during a large lexical-index catch-up. The old synchronizer selected every changed record and projected the entire backlog in one transaction. Status and Stop requests could not run until that transaction returned.

## Implementation

Schema 22 adds `knowledge_text_sweep`. An unfinished sweep retains its frozen change horizon and a tuple cursor of change sequence plus record ID. Each page commits its projected rows and cursor in one transaction. A failure rolls back both. The complete coverage sequence advances only when the sweep reaches its horizon. Changes arriving after the horizon require another sweep.

The tuple cursor handles a snapshot merge that assigns the same change sequence to many records. A new sweep starts after the previously completed sequence, so a subsequent small import does not project the previous large snapshot again.

The persistence worker shares one catch-up pump across consumers. It yields with `setImmediate` between pages. Search, context offers, embedding consumers and importer page preflight wait for complete lexical coverage. Each consumer rechecks pending changes immediately before synchronous dispatch. Its normal canonical-evidence checks still run inside its transaction.

Status, task controls and reference-only admission checks bypass the pump. Stop during importer preflight changes the task before a parsed import page can commit. The import page then fails its existing claim check. Deletion still removes search rows and FTS copies immediately in the erasure transaction. A resumed sweep reads current canonical records and cannot reinsert erased text.

Snapshot canonical merges remain atomic. The text projection can be partial while canonical evidence remains complete. A query cannot label that partial lexical projection as current. Direct synchronous `ConversationStore` callers retain their existing complete-search contract. The yielding behavior applies to the server's persistence worker.

## Page limits

Default pages target eight milliseconds of projection work, at most 128 change records and roughly 512 KiB of canonical payload text. These limits stop a page before its next record. One record remains atomic and receives a page of its own when it exceeds the byte budget. Hashing, SQLite FTS updates, transaction commits and dependency checks can exceed the time target.

This is a bounded-work design, not a hard real-time deadline. A source can contain four million UTF-16 code units, and a complex knowledge record can also require dependency traversal. A separate worker or finer FTS representation would be needed for a strict upper bound on those individual operations. The current implementation never truncates a large source or calls its unseen tail indexed.

## Regression checks

The new `text-projection.test.ts` fixture first failed because the actual worker completed retrieval before answering the following status request. It now covers:

- Interrupted pages, durable tuple-cursor restart and 300 records sharing a sequence.
- A page failure rolling back projected rows and its cursor.
- A source revision during a frozen sweep requiring another sweep.
- Status and Stop during catch-up, including a source arriving while a query waits.
- Immediate erasure of searchable copies and no resurrection after restart.
- Canonical snapshot merge, replay during catch-up and subsequent complete retrieval.
- A source exceeding the byte budget retaining its full searchable tail.
- Shared-pump failure releasing every waiter and allowing a later retry.
- Stop during importer preflight preventing parsed sources and the import cursor from committing.

Eight new tests passed. Another 41 checks passed for retrieval, rare qualifications, exact eligibility, lineage selection, streamed import, replica merge, SQL statement reuse and schema migration. Schema 20 to 21 index migration coverage remains explicit. The packaged schema 21 to 22 descriptor was evaluated forward and backward without changing retained evidence. These checks used disposable stores and no inference providers.

## 100,000-record measurement

`scripts/benchmark-text-projection.ts` seeds a disposable canonical store with 100,000 complete 406-byte sources sharing one change sequence. It compares the former source-projection loop in one transaction with paged catch-up, then measures the actual persistence worker while issuing status requests and Stop. It also projects a source near the four-million-character limit. The JSON result is written to `artifacts/text-projection-100000.json`.

One run on Node 24.21.0 measured:

| Measurement | Result |
| --- | ---: |
| Former blocking transaction | 13,446 ms |
| Paged catch-up, including yields | 9,292 ms |
| Actual worker catch-up with control probes | 10,831 ms |
| First status request during catch-up | 0.48 ms |
| Stop request during catch-up | 17.26 ms |
| Status requests completed during catch-up | 836 |
| Status latency, 95th percentile | 22.90 ms |
| Slowest status request | 82.20 ms |
| Pages | 795 |
| Median page, including transaction overhead | 10.69 ms |
| Page latency, 95th percentile | 18.58 ms |
| Slowest page | 105.31 ms |
| One 3,999,993-byte source page through worker IPC | 90.58 ms |

The old and paged runs used the same canonical source fixture, but later runs reused warm filesystem and SQLite caches. Their total times do not establish a general throughput improvement. The responsiveness result is the purpose of this change. Requests ran between pages instead of waiting for the full 13-second transaction. A large individual source still occupied the worker for about 91 ms in this fixture.

No installed owner data, active desktop, provider account, local model or LM Studio process was used. The source was an uncommitted candidate when measured. The raw artifact records that build identity rather than claiming a released binary.
