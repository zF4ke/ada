# Repeated interpretation corrections and runtime audit

The frequent "The response did not match the required format. Ada is correcting it." notices came from source-evidence validation. Eleven rejected interpretations in the initial read-only replay quoted the owner's actual text verbatim, but supplied incorrect character offsets. All eleven quotes occurred exactly once in their current source. Offline replay through the corrected parser rejected none of those proposals.

## Resolve exact quotations before committing

Ada now resolves a unique verbatim quotation to its actual UTF-16 offsets in the current source. It preserves a valid explicit occurrence when a quotation repeats. An incorrect location for a repeated quote, missing quotation, approximate quotation or malformed span still fails. There is no fuzzy matching, rewriting or case folding.

Consequences and knowledge links to the current source revision use the resolved positions. Links to other records or revisions do not receive this correction. The retained raw model proposal remains unchanged, so the journal distinguishes the proposal from committed evidence. Existing interpretation authority, uncertainty and atomicity checks still apply.

Conversation bootstrap also supplies the current source's UTF-16 length. The prompt uses that length for whole-message evidence instead of asking the model to count characters. The warning remains available for genuine invalid responses.

The source-span regression command is `node --test dist/tests/source-span-resolution.test.cjs` after building. It covers Unicode, ambiguous quotations, clipped slice bounds, current-source knowledge links, original proposal retention, idempotent delivery and a full fake-model interpretation that needs one call.

## Preserve observations during resource contention

The active Paint task exposed a separate 0.11.7 regression. A screen action supplied the latest returned observation ID, but a brief wait for another task's local resources deleted that observation before execution. The tool rejected it with "Observe the screen again before acting."

Resource waits now preserve the task-local observation under the same strict continuation conditions used to retain a native model session. The eventual input still passes native age, window, process, focus, bounds, DPI and held-input checks. Pause, Stop, owner questions, scheduled waits and steering continue to invalidate observations. Feedback still enters its waiting state.

The coordinator regression uses disposable SQLite storage, a fake desktop adapter and fake model calls. It creates resource contention between observation and action, resumes the pending operation, and requires one accepted input plus its fresh frame without another model decision. On the old code it fails with the exact observation error.

## Read-only health sample

The audit used the owner's SQLite journal in read-only, query-only mode. It did not invoke models, start local inference, control applications or restart Ada. Diagnostic scripts emitted aggregate metadata and bounded errors rather than private messages or images.

At the initial post-install snapshot, all eleven owner inputs since the 0.11.7 installation at 05:21:11 UTC were handled, and eight needed a correction. The wider replay found eleven rejected proposals. These counts describe different snapshots while the owner continued using Ada.

No provider boundary failures appeared after that installation. Nine boundary failures in the preceding 24-hour sample predated it. The live health check reported `runtimeFailed: false`, no maintenance mode and no failed components. Eighty-one completed Codex calls had a median duration of 6.305 seconds and a 95th percentile of 11.923 seconds. This is an observed sample, not a latency guarantee.

The Paint run was still active during inspection. Successful post-input captures took roughly 0.46 to 1.69 seconds in the inspected operations. One later refusal reported an actual foreground-target change, which is expected protection. A completed Paint task with no screen operations cannot qualify drawing performance. End-to-end completion time and drawing quality still need a completed representative run.

The fixes remove avoidable correction and screenshot turns. They do not establish that all computer-use tasks are fast, or that every future format warning has this cause.
