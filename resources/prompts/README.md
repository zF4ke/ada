# Ada's model prompts

Model instructions live in Markdown and are imported as text at build time. Rebuild and restart the server after edits. The portable build contains the same bundled text; it does not depend on the repository being present.

- `conversation.md` interprets incoming messages and defines when to reply, retain a note, or change work.
- `identity.md` states Ada's origin and how prompt, tool, and runtime changes become active. Conversation and work share it.
- `work.md` directs task execution and verification, including progressive reads of installed `SKILL.md` packages through `list_skills` and `read_skill`. Skill bodies are read when needed, rather than inserted into every model request.
- `self-change.md` defines evaluated source changes, readable commit messages and verified runtime adoption.
- `toolkit-development.md` defines how task-built programs expose state, actions, and verification checks.
- `context-handoff.md` requests a task handoff when working history approaches the selected route's context window.
- `knowledge.md` explains how task context is selected and revised.
- `memory-review.md` directs bounded automatic review from changed evidence, imports, feedback, recorded outcomes and periodic retained-evidence samples. It replaces the owner-task instructions for autonomous reviews; shared identity, knowledge and writing guidance still apply.
- `writing.md` contains the owner's current writing preferences. Conversation replies and task summaries share it. Later applicable owner guidance can revise the style.
- `codex-conformance.md` directs the isolated Codex subscription protocol check.
- `codex-boundary-check.md` directs synthetic built-in-tool and compaction checks in a disposable directory.
- `codex-proposal.md` asks Codex for an Ada response and tool proposals without executing them in Codex.
- `model-check.md` is the desktop connection-test request.
- `opencode-cli-entry.md` tells the installed client to use Ada's full stdin transcript and tool catalogue; `opencode-cli-tools.md` describes Ada's client-side tool proposal format.
- `tool-correction.md` guides a recorded retry after a rejected tool proposal.
- `work-response-correction.md` guides task retries after invalid or missing proposals without accumulating repeated correction messages.
- `missing-tool.md` guides a recorded retry when a provider ignores a required tool call.
- `image-inspection.md` directs a recorded image analysis through an enabled vision model.
- `screen-history-conformance.md` checks that chronological shared images both reach the model.
- `screen-chat-conformance.md` checks the live conversation path against a label supplied only in screen pixels.
- `image-conformance.md` asks the live image fixture's questions without disclosing its expected answers.
- `installed-self-change-evaluation.md` defines the observable desktop and server results for an isolated model-authored adoption check.
- `context-selection-evaluation.md`, `context-assembler-evaluation.md`, and `context-answer-evaluation.md` compare acting-model selection with a separate structured selector in isolated authored fixtures.
- `context-selection-correction.md` requests a valid structured selection after a rejected comparison response. Every retry stays in the evaluation's call and usage counts.

Keep new system prompts and reusable model instructions here. Dynamic source material stays in typed request data. Tool schemas and their short descriptions stay beside the code that implements their contracts.

The writing guidance draws on the owner's feedback, the local unslop skill, and the examples in [Wikipedia's signs of AI writing](https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing). That page describes tendencies, not a reliable authorship test. Ada applies these as writing preferences, without rewriting quotations or running a second model just to edit every reply.
