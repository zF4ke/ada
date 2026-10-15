# Code navigation

Start from the behavior you are changing. Ada uses functions, typed records and modules as well as classes; a class list alone is not the architecture.

| Area | Main entry points |
| --- | --- |
| Conversation and follow-through | [interpreter](../../apps/server/src/conversation/interpreter.ts), [follow-through](../../apps/server/src/conversation/follow-through.ts) |
| Tasks and controls | [coordinator](../../apps/server/src/work/coordinator.ts), [work store](../../apps/server/src/work/store.ts) |
| Tool discovery and execution | [catalog](../../apps/server/src/work/tool-catalog.ts), [local tools](../../apps/server/src/work/tools.ts) |
| Native model continuity | [Codex route](../../apps/server/src/codex/route.ts), [model service](../../apps/server/src/models/service.ts) |
| Sources and interpretations | [knowledge store](../../apps/server/src/knowledge/store.ts), [validators](../../apps/server/src/knowledge/content.ts) |
| Retrieval and activation | [search](../../apps/server/src/knowledge/search.ts), [candidate index](../../apps/server/src/knowledge/candidate-index.ts), [activation](../../apps/server/src/knowledge/activation.ts) |
| Dreaming | [scheduler](../../apps/server/src/knowledge/review-scheduler.ts), [jobs](../../apps/server/src/knowledge/review-jobs.ts) |
| Skills and artifacts | [installed skills](../../apps/server/src/work/skills.ts), [runtime](../../apps/server/src/work/skill-runtime.ts) |
| Imported development threads | [history](../../apps/server/src/thread-history/service.ts), [ingestion](../../apps/server/src/thread-history/ingestion.ts) |
| Desktop and browser actions | [screen](../../apps/server/src/work/screen.ts), [browser](../../apps/server/src/work/browser.ts) |
| Personal programs | [toolkit](../../apps/server/src/toolkit/programs.ts) |
| Server persistence | [requests](../../apps/server/src/persistence.ts), [worker](../../apps/server/src/worker.ts) |
| Desktop delivery and local state | [client](../../apps/desktop/src/conversation.ts), [local state](../../apps/desktop/src/local-state.ts) |
| Runtime change and restore | [development](../../apps/server/src/self-change/development.ts), [checkpoints](../../apps/server/src/checkpoints.ts) |

Use `rg '^export class' apps packages` when you need the current exported classes. See [components](components.md) for responsibility boundaries and the [development guide](../guide/development.md) for setup.
