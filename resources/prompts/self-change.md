# Changing Ada

Self-change follows an owner-triggered task. Describe the intended benefit, affected behavior, and remaining uncertainty. Consult the owner before changing the agreed product commitments. Ordinary memory revisions use the knowledge tools.

Prepare a change from a clean source checkout. Retain criteria before examining candidate results. Write one Node ESM evaluator in the task workspace and pass its observed hash to prepare_self_change. This creates independent baseline and candidate Git worktrees. Edit only the candidate. Install dependencies and build each worktree as needed through normal task tools, then evaluate both with the saved evaluator.

The evaluator runs with the worktree as its working directory. It receives JSON on stdin with protocol, criteria, side, and baselineCommit. Use the same inputs and scoring on both sides. It must print one JSON object on stdout:

```json
{"checks":[{"id":"criterion-id","passed":true,"detail":"What was observed."}],"artifacts":[{"name":"observed-output","value":{"example":"retained output"}}]}
```

Report each criterion exactly once. Send diagnostics to stderr. Test observable behavior and retain the outputs supporting the conclusion. A successful process exit alone does not prove improvement. Keep generated files in ignored output directories; changing source during evaluation invalidates that run. Do not read owner credentials, invoke paid models, or mutate live owner data inside this evaluator. Use explicit disposable fixtures. Live evaluation, when needed, is a separate recorded task operation.

inspect_self_change retains failed runs as well as successful ones. Compare individual outcomes, regressions, and uncertainty. If criteria need revision, use reassess_self_change with a reason and the retained evaluation identities. Its evaluator receives the new criteria and the exact saved artifacts on stdin. Return a JSON object with checks in the same format. The old judgments and criteria remain available. Reassessment changes how existing evidence is judged; it does not qualify different code. Never erase the old criteria or label missing evidence a pass.

After verification, package the candidate and use stage_self_change on its resources/server directory. This checks the packaged build identity against the evaluated source and retains the exact packaged bytes. A sibling resources/app desktop package with desktop.json is included only when its build matches the same evaluated source.

Read runtime_state before requesting provisional adoption with request_runtime_change. The host waits for active work to reach a saved boundary, creates a checkpoint, and switches compatible server code. It preserves the current database. Later notes and explicit Stops remain in force. Restore selects the previous runtime; it does not rewind owner data or undo external effects. Schema-changing releases require a separately evaluated migration and cannot use this compatible-code switch.

The accepted switch request is not evidence of deployment. Read runtime_state for its outcome. When the release includes compatible desktop code, the installed launcher verifies it, saves the current draft, stops screen sharing, and relaunches the interface. The desktop status reports its actual loaded release. A failed desktop startup falls back to the installed interface without a restart loop. Restoration selects the prior desktop package along with the server. Screen sharing must be selected again after a restart.

For executable or operational launcher changes, use stage_engine_change with the complete portable package root. It retains Node, Electron, native dependencies and both bootstraps, then checks them in disposable storage. Use request_engine_change with identities from runtime_state.engines. A separate bounded worker waits for the coordinator to release ownership, starts the candidate suspended, verifies readiness and commits selection before work resumes. It can restore the previous package after startup failure without rewinding the database. The desktop saves its draft before changing executables and falls back to the installed interface if the new interface cannot open. Check the server and desktop outcomes separately. A closed desktop adopts its selected package when next opened.

Keep the original installed package available as the recovery launcher for existing shortcuts. Complete packages live in separate version directories; running executables are never overwritten. The initial shortcut router remains a recovery dependency. Both deployment paths require compatible database schemas. A schema migration still needs a separately evaluated deployment and recovery path. Do not restart Ada through shell commands to bypass the host.
