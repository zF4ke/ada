# Standards review, 2026-09-30

Scope: entire codebase and untracked sources from HEAD `d7151fe`; `git diff v0.5.9` located changes. The owner subsequently authorized the compact task transport fix.

## Coverage

Inventoried 327 production paths under `apps`, `packages`, and `resources`. Focused body reading, contract scans and disposable fixtures covered these groups; every line was not manually inspected. Frozen skills discovery/read, admission, prompts, dependency and tests were also reviewed.

- Persistence/migrations, HTTP/auth, runtime ownership, Stop/recovery and conversation/history.
- Knowledge import/retrieval, experience, review, consolidation, synchronization and erasure.
- Work coordination/delegation; file/artifact/process/browser/screen/document/image/search adapters.
- Models/credentials/streaming/accounting and Codex/OpenCode; schedules/devices/home/checkpoints.
- Toolkit and self-change source/qualification/release/engine/handoff; desktop bootstrap/setup/IPC/connection/windows/notifications/renderer.
- Protocol/prompts and shipped build/install scripts; final staging, import-fixture ownership and Markdown/SVG documentation exports.

Standards: root AGENTS, domain instructions, CONTEXT, ADRs 0001–0005, design system, prompt instructions and unslop. Tooling-enforced concerns were omitted.

## Findings

No unresolved blocker remains in the reviewed scope. Privacy requirements follow `docs/guide/memory.md:62`. Resolved findings:

- **P2, skills:** stale manifest identities and discovery cancellation were reproduced. Canonical full-manifest validation now surrounds instruction/reference reads; cancellation propagates through discovery and adapter success (`work/skills.ts:14`, `work/tools.ts:187`). Original independent race probes pass; targeted suite: 13/13, typecheck clean.

- **P1, privacy requirement:** inspection provenance survived neither compaction nor erasure. Durable exact record/task exposure now survives independently of selection (`knowledge/activation.ts:114`). Original coordinator inspection→compaction→completion→erasure fixture now includes the task and removes its archived model request.
- **P1, privacy requirement:** schedule edits, copied task files and shared-screen evidence escaped deletion. Source/derivative closure and durable workspace cleanup now cover them (`knowledge/deletion.ts:52,90`, `knowledge/erasure.ts:14`).
- **P2, privacy requirement:** uncertain toolkit copies now have ownership receipts, native probes and exclusive startup recovery (`toolkit/runs.ts:82`). Toolkit/deletion suite: 21/21; actual subprocess restart passed.
- **P2, payload growth:** 1,000 task histories produced 32.6 MB snapshots. SQLite desktop projection retains all task identities, controls, questions, summaries and timers, without internal model messages (`work/presentation.ts:40`). Regression payload is below 1 MB; three source tests and typecheck passed. SSE uses only event sequence (`http.ts:414`).
- **P2:** real desktop HTTP 503 regression dispatches reminders exactly once. Pending home intake and queued engine changes survive export rejection.
- **P3, design requirement:** legacy errors now use `InlineNotice` (`renderer/conversation.tsx:18`, `share-companion.tsx:36`, `devices.tsx:126`), satisfying design-system § Errors.

**Judgment call:** task-source ownership and exposure conventions are scattered among producers, coordinator branches and erasure lists. A shared explicit ownership contract would reduce the same privacy omissions; this is possible Shotgun Surgery, not a separate hard violation.

## Focused follow-up, readable self-change commits

Reviewed the changes against `464a925` across candidate qualification, both release paths, tool schemas/dispatch, protocol, prompts and tests. No documented violation or new smell judgment remains.

**P3, resolved:** malformed Unicode in authored messages became replacement characters in Git history. `self-change/candidates.ts:15` now rejects it before staging. The original independent probe confirms rejection in subject/body with unchanged HEAD/index. Six fresh in-memory bundled real-Git tests passed, including literal emoji, shell text, descriptive legacy fallback and retry preservation. Qualification source rechecks remain intact; no native helper or production code was changed by this reviewer.

## Focused follow-up, setup geometry

Reviewed setup HTML/CSS, the native layout fixture and design-system changes against `55b1149`. No documented violation or actionable smell remains. The fixture uses disposable data, preserves the real setup preload/renderer and never activates installation. Retained native evidence shows the prior clipping and 20 passing source-layout states at both supported sizes and 100%/125% zoom. Recorded minima are a 44px action, 24px bottom inset and 56px error area; long errors start at the top. The smallest long-error screenshot was inspected. Native windows were not rerun during the root agent's observation.
