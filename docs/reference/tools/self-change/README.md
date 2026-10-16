# Self-change

[Tool directory](../../../guide/tool-reference.md)

Open a schema for its full description and exact input contract.

| Tool | Purpose |
| --- | --- |
| [`create_checkpoint`](create_checkpoint.json) | Create and verify a local database and asset checkpoint before a requested system change, or when the owner asks. |
| [`evaluate_self_change`](evaluate_self_change.json) | Run the saved evaluator against the original baseline or current candidate. |
| [`inspect_self_change`](inspect_self_change.json) | Read a proposed change and all retained evaluations, including failed runs and criterion-by-criterion comparisons. |
| [`prepare_self_change`](prepare_self_change.json) | Retain a proposed benefit and fixed evaluation criteria, then create separate baseline and candidate Git worktrees from the running version's source commit. |
| [`qualify_self_change`](qualify_self_change.json) | Freeze and commit a passing evaluated candidate before building its deployment package. |
| [`reassess_self_change`](reassess_self_change.json) | Save revised criteria and run a new evaluator over the exact artifacts retained by earlier evaluations. |
| [`rebase_self_change`](rebase_self_change.json) | Carry this task's draft or evaluated edits onto changed running source in a new proposal and worktree, retaining the old draft, index and evaluator. |
| [`request_engine_change`](request_engine_change.json) | Request adoption of a staged complete executable package or restoration of the previous package. |
| [`request_runtime_change`](request_runtime_change.json) | Request provisional adoption of a staged server runtime, or restoration of the previous runtime. |
| [`runtime_state`](runtime_state.json) | Read the active and previous runtime identities plus requested switches and their observed results. |
| [`self_change_contract`](self_change_contract.json) | Read the development and evaluation contract and source checkout location before changing Ada itself, including desktop UI, chat colors, prompts, or tools. |
| [`stage_engine_change`](stage_engine_change.json) | Stage an evaluated complete Windows package including Node, Electron and launchers. |
| [`stage_self_change`](stage_self_change.json) | Verify the passing candidate and packaged build, then retain an immutable runtime release. |
