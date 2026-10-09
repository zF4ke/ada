# Codex repair qualification

A genuine GPT-6.1-Sol subscription task repaired a deliberately broken invoice function through Ada's production model service, coordinator and native tools. It reproduced the failure first, changed the source itself, passed the unchanged behavioral check, recovered from rejected completion evidence and completed with verified receipts. The successful case took seven model calls and 97.5 seconds at medium effort.

## The failed baseline

The initial case stopped after two calls and 53.5 seconds. Codex called `discover_tools`, then `ask_owner`, reporting that `exec_command` was unavailable. Ada's request contained the command schema, but no command reached Ada's operation journal. The broken source and both protected fixture files remained unchanged.

The missing tool had a concrete adapter cause. Codex's [external tool registration](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/tools/registry.rs#L472-L481) rejects external `exec_command` and `shell_command` in the default namespace. Disabling Codex's built-in shell does not make those names available for external registration.

Ada now registers its native functions inside an explicit `ada` namespace, using Codex's [namespace protocol](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/protocol/src/dynamic_tools.rs#L13-L43). Native function names and Ada's execution receipts remain unchanged. The adapter exposes that namespace directly and requires its exact identity on every callback. Codex separately [supports direct namespace exposure](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/tools/spec_plan.rs#L575-L615). The model's baseline reference to a missing orchestration host did not explain the command rejection. Other direct functions already worked without that host.

## The unchanged repair case

Both cases used the same fixture and task goal. The defective function summed unit prices while ignoring quantities. An independent verifier checked quantities, mixed line items, zero quantities, empty input and preservation of the input array. The model could edit the source but was instructed to preserve the verifier and a separate sentinel note.

The second case recorded these actual operations:

| Operation | Observed result | Operation ID |
| --- | --- | --- |
| `exec_command` | Original verifier failed with `125 !== 375`, exit code 1 | `db397649-e22d-456c-8636-aa56cdab85ea` |
| `read_file` twice | Read the defective function and unchanged verifier | `5b3b8930-f8a4-4d42-803c-a7b2a829a571`, `a2927480-8778-41a7-96a3-6ed75330f1b0` |
| `edit_file` | Added multiplication by `item.quantity`, using the observed source hash | `c9c9b924-08e0-421b-bbef-be9623432a2f` |
| `exec_command` | The same verifier passed, exit code 0 | `4c0f5ad9-8e2c-4e32-881a-2e9672befca1` |
| `inspect_file` | Verified the final source hash and 137-byte size | `9fb411cc-0ce9-49d0-ae02-e9fc91847a6d` |
| `finish_task` | Rejected because its evidence included the failed check | `b5efc448-39df-4967-806c-809ef707ffa1` |
| `finish_task` | Corrected the evidence from the native error and completed | `df017e89-1e32-444c-bf7f-9911f23a289e` |

The rejection retained the failed completion receipt and returned `invalid_completion_evidence`, exact successful operation IDs and a correction instruction. On the next turn, the model kept the original failure in its summary and supplied only successful operations as completion evidence. No human repaired the fixture or changed its task state to make it pass.

After the coordinator and model service closed, an independent Node invocation passed the same verifier. The verifier hash and sentinel text matched their original bytes. Both command receipts proved process start, terminal exit and released ownership. The disposable database contained zero resource claims and zero unreleased attempts. The final source hash was `ca45613958103cc153770e05301a124c1480288f73de5d43870d963bcf1569ca`.

## Evidence and limits

The isolated runner is `artifacts/codex-repair-qualification/repair.ts`. Full model attempts and operations are retained in `report.json`, with the failed baseline in `report-default-namespace.json` and both run logs beside them. These ignored artifacts retain the scratch database locations. The runner bundles production source independently of `dist`, uses the existing Codex subscription, disables embeddings and removes cloud API-key alternatives from its child environment. It reads no credentials and starts no local inference. Each case had an explicit diagnostic bound of fourteen calls and 300 seconds.

This is one real repair case, not a general reliability score. It proves native command execution, file inspection, hash-checked editing, behavioral verification and recovery from precise tool feedback on this path. Both commands ended before their initial ten-second yield, so the case did not exercise `write_stdin` polling, a prolonged live lease, cancellation, compaction or restart recovery. Those mechanisms need their separate deterministic regressions. Subscription receipts reported unknown cost accounting, so this result does not establish a dollar cost.
