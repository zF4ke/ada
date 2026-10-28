# Component reference

[System maps](system-map.md) | [Feature directory](../guide/features.md) | [Tool contracts](../guide/tool-reference.md) | [Class inventory](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/architecture/class-inventory.md)

Use this page to find the implementation behind a diagram. The guides explain controls and setup.

## Conversation and desktop

The client retains your draft and outbox, reconciles server receipts, and reconnects after an outage. The server interprets saved input against nearby conversation, current task intent and selected knowledge. It can keep a note, reply, ask a question or create work.

| Responsibility | Entry point |
| --- | --- |
| Drafts, pending commands and dismissed views | [LocalStateStore](../../apps/desktop/src/local-state.ts) |
| Delivery, receipts and replay | [ConversationClient](../../apps/desktop/src/conversation.ts) |
| Height, resize and window continuity | [Presentation](../../apps/desktop/src/presentation.ts) |
| Meaning and consequences of an input | [Interpreter](../../apps/server/src/conversation/interpreter.ts) |
| Atomic interpretation changes | [Conversation store](../../apps/server/src/conversation/store.ts) |
| Failure evidence available in chat | [Conversation diagnostics](../../apps/server/src/conversation/diagnostics.ts) |
| Answering after completed work | [Follow-through](../../apps/server/src/conversation/follow-through.ts) |

## Retrieval and activation

Retrieval proposes candidates. The model selects exact revisions for a purpose, with gaps and exclusions recorded. Freshness checks keep later work from silently using changed evidence. The server does not put every memory into every model call.

| Responsibility | Entry point |
| --- | --- |
| Retained claims, links and revisions | [Knowledge store](../../apps/server/src/knowledge/store.ts) |
| Text and meaning search | [Search](../../apps/server/src/knowledge/search.ts) |
| Candidate references, scoped eligibility and required graph closure | [Candidate index](../../apps/server/src/knowledge/candidate-index.ts) |
| Paged model discovery without repeated source bodies | [Connections](../../apps/server/src/knowledge/connections.ts) |
| Transactional activation and reference-only dispatch checks | [Activation](../../apps/server/src/knowledge/activation.ts) |
| Selected evidence and freshness | [Work context](../../apps/server/src/work/context.ts) |
| Background reviews and delayed feedback | [Review jobs](../../apps/server/src/knowledge/review-jobs.ts) |
| Review cadence, owner priority and bounded revisits | [Review scheduler](../../apps/server/src/knowledge/review-scheduler.ts), [policy](../../apps/server/src/knowledge/review-policy.ts), [revisit selection](../../apps/server/src/knowledge/review-revisit.ts) |
| Review findings and delivery receipts | [Insights](../../apps/server/src/knowledge/insights.ts) |
| Imported files and provenance | [Import store](../../apps/server/src/knowledge/import-store.ts) |

Routine reviews are quiet. An insight must reference current selected evidence and actual review triggers. Insights appear in Ada's conversation, not as Windows notifications. Dismissing one in chat doesn't delete the underlying knowledge.

Search discovery and action validation have different costs. Discovery keeps an exact eligible-count aggregate and ranks matching references. Dispatch checks only the activation's references and current obligations. Shared [SQL statements](../../apps/server/src/statements.ts) reuse fixed templates with bound values on the owning database connection. Evidence traversal starts from the affected revisions, so inspecting one selected source does not scan every retained source. [Measured redesign and remaining costs](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/research/harness-efficiency-pipelines-2026-10-09.md).

A relationship revision owns participant links and original-source evidence with distinct roles. Evidence and task links alone do not create a semantic relationship. Persistence and model review checks cover accepted relationships, scoped connections and duplicate corroboration. These checks do not imply that every owner source has been processed or that a sparse graph needs invented links.

## Tasks, tools and models

A task has its own identity, intent, selected evidence and attempt history. The model proposes steps. Admission checks current intent and resource ownership before dispatch. An observed result is retained even when the external effect is uncertain. Stop is durable before cancellation.

| Responsibility | Entry point |
| --- | --- |
| Task progression and proposals | [Coordinator](../../apps/server/src/work/coordinator.ts) |
| Durable tasks, attempts and effects | [Work store](../../apps/server/src/work/store.ts) |
| Compact desktop task snapshots | [Task presentation](../../apps/server/src/work/presentation.ts) |
| Delegation and registered capabilities | [Toolkit](../../apps/server/src/toolkit/tools.ts) |
| Interrupted toolkit process ownership | [Toolkit runs](../../apps/server/src/toolkit/runs.ts) |
| Conventional installed skill packages | [Installed skills](../../apps/server/src/work/skills.ts) |
| Managed public artifact dependencies | [Skill runtime](../../apps/server/src/work/skill-runtime.ts) |
| Local T3 Code and Codex history | [Thread history](../../apps/server/src/thread-history/service.ts) |
| Document extraction | [Documents](../../apps/server/src/work/documents.ts) |
| Model route, account and usage | [Models](../../apps/server/src/models/service.ts) |
| Due occurrences and durable delivery | [Scheduler](../../apps/server/src/scheduling/scheduler.ts) |

Sharing supplies requested images and bounded history. Browser sessions belong to a task. Windows input needs a current native observation; sharing an image does not authorize input. See [tools and screens](../guide/capabilities.md) for the access choices.

Skill discovery supplies package descriptions and exact identities. Ada reads relevant instructions and references progressively. Installed instructions guide a task; they do not grant tools or override the owner's request.

## Servers, change and recovery

Each server owns its database and task runtime. Paired servers exchange retained knowledge over authenticated Tailscale connections, preserving concurrent revision heads and deletion history. Clients can use a selected remote server. The installer remembers which components belong on the PC.

| Responsibility | Entry point |
| --- | --- |
| Pairing, peers and periodic sync | [Devices](../../apps/server/src/devices/service.ts) |
| Verified knowledge exchange and merging | [Transfer](../../apps/server/src/knowledge/transfer.ts) |
| Server GUI and process controls | [Server manager](../../apps/desktop/src/server-manager.ts) |
| Remote client connection | [Remote connection](../../apps/desktop/src/remote-connection.ts) |
| Verified whole-home transfer | [Home migration](../../apps/server/src/home-migration.ts) |
| Managed source on an installed PC | [Development](../../apps/server/src/self-change/development.ts) |
| Candidate evaluation and adoption | [Engine host](../../apps/server/src/self-change/engine-host.ts) |
| Compatible restoration | [Checkpoints](../../apps/server/src/checkpoints.ts) |

Source changes start from the current adopted version, build and evaluate in isolation, then switch at a safe handoff. Server, client and manager report their own loaded versions. Retained owner data survives adoption; a failed handoff keeps a compatible recovery path.

## Storage boundary

[HTTP](../../apps/server/src/http.ts) validates authenticated commands. [Persistence](../../apps/server/src/persistence.ts) sends typed requests to a single [SQLite worker](../../apps/server/src/worker.ts). Model and network calls happen outside database transactions. Original command IDs and durable receipts distinguish a retry from new work.

Permanent erasure removes dependent retained material and propagates deletion markers to replicas. Restoring a checkpoint cannot erase later Stop intent or resurrect permanently deleted knowledge. See [recovery](../guide/recovery.md) and [validation limits](../guide/validation.md).
