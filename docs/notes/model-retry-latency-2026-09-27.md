# Model retries and task latency

The stalled Luna task repeatedly sent the same 108 KB request. A proposal-only replay reproduced the problem without executing task actions. Luna returned a valid `select_knowledge` proposal after 21 seconds, then submitted three additional proposals. Ada marked the whole turn invalid because of those later submissions. The task coordinator then replayed the original request.

The adapter also retained a rejection flag after corrected arguments, so a valid correction could still fail. Its generic tool error did not explain the argument problem.

The fix retains the first valid Codex proposal and ignores later submissions in that turn. Rejected arguments receive schema diagnostics and can be corrected before the turn ends. A turn with no accepted proposal retains its failure diagnostic for the next attempt. No proposal runs inside Codex; Ada's admission journal still owns execution.

Task retries now distinguish output correction from a connection retry. Invalid or missing proposals start a recorded request with correction guidance and refreshed task context. Only the latest correction is included. Connection retries preserve request identity, backoff, cancellation, and accounting. Task requests require a tool proposal. Zen now returns schema diagnostics like OpenRouter and the CLI route.

Before context selection, the request offers seven context and history tools instead of the full 56-tool roster. All work tools return after selection. The captured request shrank from 108 KB to 73 KB without removing candidate evidence. This change applies to every task model.

## Evidence

- The protocol regression reproduced rejection of a corrected proposal before the fix and passed afterward.
- The original live request completed with an accepted proposal in 22 seconds after the adapter fix. A separate replay with fewer tools completed in 25 seconds. These single samples establish recovery, not a latency benchmark.
- An isolated Luna task wrote a file, read it back, corrected an unverified completion proposal, and completed in 38 seconds across three successful model calls.
- Coordinator regressions cover empty output, schema corrections, bounded feedback, separate accounting records, connection retries, and Stop during backoff.

Reported input tokens include repeated internal model passes after tool acknowledgements. They do not measure unique prompt size. Provider latency still varies. The fix removes Ada's observed retry loop; it does not promise instant inference or eliminate every possible provider failure.

To run the isolated task check again:

```powershell
npm run build
node dist/tests/evaluate-codex-task.cjs --live --model codex/gpt-6-luna
```

The check uses a temporary database and workspace. It does not change the owner's model configuration or execute the stalled task against their files.
