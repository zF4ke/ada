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


## Follow-up: context compaction loop

The next live inspection found seven compaction calls between 15:13 and 15:17 UTC. Their proposals were accepted by the adapter, but execution rejected their references. The references were not operation IDs. The worker returned only `invalid_input`, discarding the explanation. Individual calls mostly took 19–39 seconds, while the repeated compactions consumed almost four minutes.

The task's earlier cumulative usage also inflated the context estimator. A 73 KB request was treated as near the 258,400-token window because a prior multi-pass call billed 346,291 input tokens. Billing is not a measurement of one request's context.

The follow-up changes cover these shared task paths:

- Context calibration accepts only explicitly scoped single-request measurements. Existing unscoped billing totals use the byte estimate instead.
- Compaction names the required ID type. Unknown references are retained as unverified citations in the working note, never accepted as execution evidence. Real observations remain available through task history.
- Storage validation retains its deliberate explanation across the worker boundary. Control codes remain unchanged. Unexpected storage errors still hide internal details.
- Rejected stale selections refresh their offer. Valid activations are reused after checking for new guidance, avoiding repeated retrieval between tools.
- Polling a running model result respects cancellation, including providers that never settle their result.

Regression tests cover the captured token ratio, worker error details, bad compaction references followed by verified completion, stale selection recovery, and stopping during result polling. The existing suite covers context deletion, owner corrections, schema retries, provider backoff, unknown tool outcomes, and completion evidence. These checks run without modifying the live task or owner configuration.

Verification: 294 of 295 full-suite checks passed on the first run. The screen-input check detected a held input and passed when rerun. All 33 context/coordinator checks passed on the final build, including the additional polling-cancellation regression. An isolated live Luna file task completed and verified its result in 61 seconds. This is a recovery check, not a latency benchmark.


## Self-change routing

A resumed desktop styling task treated its empty scratch workspace as missing source, guessed a toolkit application identity, and asked the owner to focus the window. The configured Ada checkout was available; the task never called self_change_contract.

Task context now includes the resolved source checkout separately from the scratch workspace. Shared work instructions explicitly route Ada's desktop UI and styling changes through source evaluation and adoption. Toolkit identities must come from discovery. A regression checks the real paths passed to the model. A proposal-only replay of the stalled Luna request selected self_change_contract in 13 seconds with the corrected context. No proposed actions were executed during that replay.
