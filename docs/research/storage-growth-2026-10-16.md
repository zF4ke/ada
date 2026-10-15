# Storage growth and cleanup

Ada's retained home reached 122,540,288,812 bytes. The drive had about 6.9 GB free, and a task's checkpoint operation returned `storage_failure`.

| Location | Measured bytes |
| --- | ---: |
| Workspaces | 84,304,379,282 |
| Checkpoints | 21,074,311,314 |
| Live SQLite database | 9,994,567,680 |
| SQLite WAL | 63,699,376 |
| Runtime releases | 3,938,869,162 |
| Bundled tools | 2,210,674,346 |

The workspace count was 725,564 files. These were isolated candidate dependencies and build output as well as source. Cleanup waited for every worker to stop, considered only terminal tasks, and normally waited a day. That left old candidate copies while other work continued.

The event journal also serialized each task's entire continuation on every update. Recent event payloads were about 1.8 MB each. The canonical task and operation journal already retained the context and evidence. Checkpoints copied that oversized database before pruning older snapshots.

## Applied maintenance

The owner authorized removing old checkpoints. Ada's checkpoint API removed two obsolete unpinned copies totaling 12,054,728,704 bytes. The current runtime rollback checkpoint remained protected.

The tested workspace cleanup removed recognized generated directories from 17 terminal candidate pairs. Source drafts, unknown files, evaluation evidence and source commits remained. Free space rose to about 67 GB before database compaction. This is observed free space, not an exact attribution of every byte to one directory.

Offline journal maintenance worked on a separate database copy. It changed 25,154 event payloads and reduced the database from 10,023,264,256 to 1,311,649,792 bytes. All 86 table signatures were compared, with the expected compact projection for event values. Sparse rowid cursor mappings, foreign keys and integrity checks passed. Canonical task continuations, operations, observations, original owner answers and other tables remained intact. The original file was retained for verification after restart.

Independent preservation checks also confirmed the saved desktop draft and view state, 125 input records, 84 task identities and goals, 1,219 knowledge revisions, model configuration, credentials and external projects.

## Prevention

New events use compact state and preserve original owner answers. Compact checkpoint exports exclude unused pages and verify rowid mappings. In-place SQLite `VACUUM` is unsuitable here because history uses implicit rowids; [SQLite documents that these can change](https://sqlite.org/lang_vacuum.html).

Workspace cleanup checks every two minutes and uses task-specific scheduling exclusion. It retains one current unfinished candidate, active drafts, unreleased operations, evaluations and required runtime sources. Known unused generated folders can be removed independently of source drafts. Checkpoint retention targets one automatic copy within 1 GiB, with protected recovery references and explicit pins as exceptions.

The stalled tasks had no new operations after 22:45 UTC while health still reported a healthy runtime. The exact private scheduler failure could not be recovered from the old API. A reproduced observability gap showed that coordinator faults never reached health. Health now reports terminal scheduler faults with sanitized codes while keeping Stop, input and shutdown available. This establishes the gap, not the exact cause of that historical stall.

See [Recovery](../guide/recovery.md) for retention and [Development](../guide/development.md#compact-an-older-task-journal) for the offline procedure. The related issues are [#69](https://github.com/zF4ke/ada/issues/69) and [#70](https://github.com/zF4ke/ada/issues/70).
