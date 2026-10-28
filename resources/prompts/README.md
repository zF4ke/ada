# Ada's model prompts

Model instructions live in Markdown and are imported as text at build time. Rebuild and restart the server after edits. The portable build contains the same bundled text; it does not depend on the repository being present.

## Always included by request type

| Request | Shared instructions |
| --- | --- |
| Conversation | `conversation.md`, `identity.md`, `memory-recall.md`, `writing.md` |
| Legacy task findings without a final answer | `conversation-follow-through.md`, `identity.md`, `memory-recall.md`, `writing.md` |
| Owner task | `work.md`, `identity.md`, `knowledge.md`, `memory-recall.md`, `writing.md` |
| Automatic memory review | `memory-review.md`, `identity.md`, `knowledge.md`, `memory-recall.md`, `writing.md` |
| Image inspection | `image-inspection.md`, `writing.md` |

`writing.md` applies to all Ada-authored text on these paths, including replies, questions, summaries, review findings and messages to other people through task tools. It combines clear-writing preferences with context-sensitive voice guidance. Short ordinary replies and silence are valid; humor is responsive rather than a default performance. Required authorship disclosures remain intact. It is bundled directly; reading an installed unslop skill is not required for ordinary replies. Test requests and internal protocol probes have their own instructions. Following a prompt is model behavior, so inclusion alone does not prove compliance.

Owner-facing tool fields follow the same writing guidance. Review summaries explain the actual notes and changes in plain language. Operation IDs belong in `finish_task.evidence`; record and revision references stay in structured evidence and retained history rather than routine summaries. The [October 9 writing check](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/research/memory-review-writing-2026-10-09.md) records the confusing installed output and a genuine review after this clarification.

## Runtime prompts

- `conversation.md` interprets incoming messages and defines when to reply, retain a note, or change work.
- Clear requests authorize the work without task-specific wording. Conversation uses relevant retained evidence before asking for context, answers directly when its reads suffice, and starts or steers a task when the request needs execution. Task instructions require follow-through within the requested scope. Discussion, notes and requests to plan remain separate from implementation authority.
- Retained conversation exchanges provide past context before the current source. Only the current source authorizes this turn's consequences. The Codex route can continue its existing native thread using the previous interpretation's committed receipt.
- `conversation-follow-through.md` turns retained task findings into an answer to the exact owner question. It can retrieve missing evidence or request linked continuation of a concrete unfinished part of the original request. Later corrections and publication checks still apply.
- A task with a nonempty `result.summary` already has its final owner-facing answer. Messages renders it verbatim and skips conversation recomposition. Old composed replacements remain retained but do not hide that original answer. The task's `finish_task` contract requires the complete answer, useful Markdown and links. Legacy tasks without a final answer retain the follow-through path.
- `identity.md` states Ada's origin and how prompt, tool, and runtime changes become active. Conversation and work share it.
- `work.md` directs task execution and verification, including progressive reads of installed `SKILL.md` packages through `list_skills` and `read_skill`. Skill bodies are read when needed, rather than inserted into every model request.
- Integration plugins own their workflow guidance under their inventoried package source. The initial task catalog lists short family descriptions. `discover_tools` exposes selected schemas; `integration-guidance.ts` adds only guides whose tools are currently exposed and authority-eligible. Exact-name discovery also loads its guide. The coordinator reconstructs this selection for each request, so restart and history compaction retain needed guidance. Ordinary conversation and automatic memory reviews do not receive these guides. A task keeps discovered tools and their guides for its remaining lifetime; they are not repeatedly appended to history.
- The screen guidance in `work.md` keeps implementation verification in isolated background checks. Passive observations cannot activate targets or authorize input. Requested application work prefers scoped background controls, then bounded brief foreground work in the same application. Interactive mode supports sustained foreground work. Deferred live checks remain unverified limitations.
- Requested monitoring uses `wait_for_update` between checks. Its retained deadline survives restart and frees the worker without shell waits or idle model calls. It does not observe a change, authorize new work or keep an old interactive screen observation valid.
- Read-only host discovery supplies verified starting paths when needed. External thread discovery defaults to thirty days and supports older history and bounded lexical message searches. Requested imports stream through a journaled task operation; neither full histories nor all installed skills are inserted into ordinary prompts.
- `self-change.md` defines evaluated source changes, readable commit messages and verified runtime adoption.
- `plugin-development.md` loads only when an owner task calls `inspect_ada_plugins` with `development: true`. It explains when to use an existing contribution, a new plugin, a source patch or a core fix. Ordinary conversation and memory review do not receive it.
- `update-merge.md` supplies the owner-request template used by Setup and the personal source manager. It prepares an evaluated candidate for human review without authorizing activation, publication or remote source changes.
- UI changes also require the repository design guide, applicable UI skills, computed typography comparisons and rendered narrow/normal checks. These are task-specific reads rather than extra context in every conversation.
- `toolkit-development.md` defines how task-built programs expose state, actions, and verification checks.
- `context-handoff.md` requests a task handoff when working history approaches the selected route's context window.
- `memory-recall.md` guides batched facet expansion, evidence use declarations, contextual corrections and material recall gaps. Conversation and tasks share it. Direct search is the default; `search_knowledge.topic` opts into experimental exact-passage briefs without a summarizer call. Full receipts stay in persistence; actor requests carry compact obligations and track which exact passages were delivered after context projection.
- `knowledge.md` explains how task context is selected and revised.
- `memory-review.md` directs bounded automatic review from changed evidence, imports, feedback, recorded outcomes and periodic retained-evidence samples. It replaces the owner-task instructions for autonomous reviews; shared identity, knowledge and writing guidance still apply.
- `writing.md` contains the owner's current writing preferences. Conversation replies and task summaries share it. Later applicable owner guidance can revise the style.
- Shared writing guidance also describes Markdown in replies and delivered-file readers, so ordinary answers can stay in chat.
- `codex-proposal.md` asks Codex for an Ada response and tool proposals without executing them in Codex.
- `codex-continuation.md` guides task-scoped native Codex calls that wait for Ada's journaled execution results and continue in the same provider turn. Selected skill guidance is re-supplied from observed reads after a context handoff.
- `codex-native-web.md` guides explicitly admitted Codex public web turns. Ada proposals remain unexecuted until the complete native turn returns; actual results continue in the same thread's next turn.
- `model-check.md` is the desktop connection-test request.
- `opencode-cli-entry.md` tells the installed client to use Ada's full stdin transcript and tool catalogue; `opencode-cli-tools.md` describes Ada's client-side tool proposal format.
- `tool-correction.md` guides a recorded retry after a rejected tool proposal.
- `work-response-correction.md` guides task retries after invalid or missing proposals without accumulating repeated correction messages.
- `missing-tool.md` guides a recorded retry when a provider ignores a required tool call.
- `image-inspection.md` directs a recorded image analysis through an enabled vision model.

## Test prompts

Test-only prompts live in `tests/` and are imported by evaluation scripts, not ordinary replies.

- `tests/codex-conformance.md` checks the isolated Codex subscription protocol.
- `tests/codex-boundary-check.md` checks synthetic built-in tools and compaction in a disposable directory.
- `tests/screen-history-conformance.md`, `tests/screen-chat-conformance.md` and `tests/image-conformance.md` check image delivery and answers without disclosing expected results.
- `tests/installed-self-change-evaluation.md` specifies observable results for isolated model-authored adoption.
- `tests/context-selection-evaluation.md`, `tests/context-assembler-evaluation.md`, `tests/context-answer-evaluation.md` and `tests/context-selection-correction.md` compare context selection and retain correction calls in evaluation accounting.
- `tests/recall-answer-evaluation.md` compares answers from bounded original and adaptive retrieval using held-out synthetic histories and the same explicitly selected route.
- `tests/task-file-fixture.md`, `tests/task-toolkit-fixture.md` and `tests/task-delegated-toolkit-fixture.md` specify isolated task-execution fixtures.

Keep new system prompts and reusable model instructions here. Dynamic source material stays in typed request data. Tool schemas and their short descriptions stay beside the code that implements their contracts.

The writing guidance draws on the owner's feedback, the local unslop skill, and the examples in [Wikipedia's signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing). That page describes tendencies, not a reliable authorship test. Ada applies these as writing preferences, without rewriting quotations or running a second model just to edit every reply.
