# Execution workflow audit

This pass uses the owner's running task as read-only evidence. It does not implement that task's feature requests, change its state, or replace its candidate. The owner asked for introspection of the actual T3 Code and Codex threads as well as the cloned harness source.

## What the threads show

The current Ada T3 thread had 1,663 completed tool activity records at inspection. Of those, 383 records mentioned `rg`, 842 mentioned `Get-Content`, and 232 were native file-change activities. These are overlapping counts, not mutually exclusive tool categories. The thread had 65 records containing `Promise.all`, 14 context compactions and many browser and image inspections. Raw conversation text, credentials and command outputs are not copied into this report.

Three local Codex sessions with this repository as their recorded working directory contained 253 custom tool calls. Their call bodies included 96 uses of `rg`, 133 of `Get-Content`, 84 of `apply_patch`, 16 process polls and three explicit parallel batches. These are observed tool choices, not evidence about a model's training data. Some sessions were parallel agent work within the same effort.

The T3 log also marks 190 tool activities failed. That is not a count of model mistakes. It includes intentional failing regression tests, assertion failures, missing paths and timeouts. Copying everything done in those threads would copy errors too. The useful pattern is focused inspection, direct editing, retained process results and checks that can expose the actual defect.

## Ada's observed friction

The saved task repeatedly read small source sections through separate model turns. At one snapshot its request was 865,138 JSON bytes. Much of the growth came from retained native reasoning and old shell or browser receipts. Native reasoning must remain exact for provider continuation compatibility. Old successful receipt bodies can be projected because the underlying durable operations remain retrievable.

The task wrote a shell replacement script using source text that did not match the candidate and received a failed receipt. It recovered, but Ada had no native focused edit tool. Its evaluator counted token-related words and looked for CSS strings. Those checks cannot establish rendered units, hover colors, preview interactions or provider compatibility. Typecheck passing also cannot establish those behaviors.

Ada already supports PowerShell through `run_shell`, including `Get-Content`, with owned descendant processes and cancellation. It recommended `rg` while relying on the owner's PATH to supply it. Its noninteractive PowerShell calls also retained repeated serialized progress metadata from module initialization.

Read-only inventory found nine self-change proposals, 18 worktree directories and 13 dependency trees. Four proposals belonged to completed tasks, four to stopped tasks and one to the current task. The owner subsequently authorized discarding the stopped tasks' abandoned drafts. Their Git files point to a missing former OneDrive checkout, so normal registered-worktree cleanup alone cannot remove them.

## Implemented upgrades

- `edit_file` adopts OpenCode's familiar `oldString` and `newString` contract. It makes a focused verified write and preserves CRLF endings. A real prepared candidate worktree test proves it edits the candidate without changing its baseline or source repository. It is not presented as Codex's different freeform `apply_patch` grammar.
- `read_file` accepts line ranges, returns navigation information and preserves the whole-file hash. This reduces model input while retaining exact file evidence.
- Older successful tool receipts are projected after a documented recent working set. Exact operation IDs and `read_task_history` references retain access to full results. Failures, authority contracts, owner input and native assistant continuations stay intact. Read-only replay of the observed request removed 202,715 bytes. This is a serialized-byte measurement, not a claimed provider token saving.
- The package includes [ripgrep 15.2.0 from its official release](https://github.com/BurntSushi/ripgrep/releases/tag/15.2.0), with its published Windows asset size and SHA-256 digest checked before extraction. Its executable and license files ship with the server. Task PATH includes it without depending on Codex being installed.
- A shared PowerShell command builder suppresses progress UI metadata while preserving Unicode output, real errors, process ownership and Stop behavior.
- Work and self-change instructions favor current source inspection, focused native edits, relevant repository checks and observed interaction or protocol results. No extra model pass judges every edit, and no new output ceiling is introduced.
- Daily worktree cleanup targets clean candidates belonging to old completed tasks and abandoned stopped tasks. Active drafts, unresolved evaluations, running and rollback source provenance, existing commits and retained evaluation records are protected. Registered worktrees are removed through Git. Stopped worktrees whose Git metadata is already missing have a separate managed-path cleanup contract.

## Reference mechanisms and remaining gaps

The pinned [Codex instructions](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/gpt_5_2_prompt.md) favor focused `rg` discovery, parallel independent reads and tests that begin near the changed behavior. Its [history manager](https://github.com/openai/codex/blob/14c8b7771ab2b617a131f5d8e55e98d18e56ed09/codex-rs/core/src/context_manager/history.rs) separates the model window from the full retained rollout. OpenCode's [compaction module](https://github.com/anomalyco/opencode/blob/663fbd7573705c13fcb3a4adabf53312e1e3ae59/packages/opencode/src/session/compaction.ts) retains recent tool output while pruning older output. The native file-tool comparison is recorded in [native-file-tools-2026-10-09.md](native-file-tools-2026-10-09.md).

The follow-up implements Codex's Begin Patch language through OpenCode's JSON `patchText` wrapper, plus managed `exec_command` and `write_stdin` sessions. Patch changes validate together before publication, retain workspace write claims and return verified file receipts. Session launch, polling, stdin and cancellation retain the original process ownership until the helper proves its entire tree has exited. [File-tool findings](native-file-tools-2026-10-09.md) and [session contracts](managed-shell-sessions-2026-10-09.md) record the exact scope and limitations. Native reasoning history still eventually needs a real context handoff. Receipt projection cannot eliminate that requirement.

The installed active owner tasks exposed 64 native functions with 48,795 serialized schema bytes per request at this follow-up inspection. The catalog included specialized document, import, toolkit and runtime-update tools even when unused. Following Codex's deferred exposure design, Ada now offers a 26-tool default catalog with explicit persistent discovery. [The discovery audit](deferred-task-tools-2026-10-09.md) records the measured schema reduction, authority checks and durable exposure behavior.

Improved tools and instructions reduce friction, but they do not prove that every model will batch reads or write meaningful tests. The running owner's task remains a model execution to monitor, not a task to complete manually from this outer agent.

## Observed outcomes

The main regression run passed 116 checks. The final cleanup and coordinator boundary run passed 24, including moved repositories, stopped drafts and dependency junctions. Typecheck passed. The official packaged ripgrep binary ran successfully in a disposable package directory. All local-model protocol coverage uses fake servers.

After the owner's explicit instruction to discard stopped tasks, the checked cleanup removed eight worktrees belonging to four stopped proposals. There were no cleanup errors. Saved proposal and evaluation records remain. Ada independently completed its current task and adopted commit `96e3562de064aa5d8ae38afc850ac475b590d0c3` on the server and desktop. Its completion report disclosed its static verification limits. The outer agent did not edit or complete that task's candidate.
