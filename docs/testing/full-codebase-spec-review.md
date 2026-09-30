# Full codebase spec review

Reviewed on 30 September 2026, starting at `d7151fe31fcae78e79cd6e5d74987c339a2a8149`, including the current working tree and untracked production sources. This is the Spec axis. Coding standards have a separate review.

## Specification and scope

The specification is issue #17 and its implementation children #18 through #33, the current #28, #30, #34, #39 and #46 bodies, the untouched original briefs in `docs/notes/brain.txt` and `memory-and-evaluation.txt`, the agreed closure in `docs/design/memory-exploration.md`, and `docs/architecture/original-plan-status.md`. Issue bodies were read through `gh`; the latest follow-up bodies were also read from `.ada-open-issues-finish.json`.

The current decisions in ADRs 0001 through 0005 govern implementation. The owner's later requirements govern the compact near-black and teal UI, separate read-only Refresh and explicitly confirmed Sync actions, independent installation roles, offline knowledge catch-up and explicit server migration. The owner waived physical second-display acceptance. A hypothetical phone client, non-Windows release, model weight training and autonomous external research are exploratory ideas, not agreed requirements for this release.

This pass covered the production module groups below, rather than only the diff. The diff from `v0.5.9` located changes; it did not define the review boundary. Asset files and generated outputs were checked through their consumers, packaging rules and recorded acceptance evidence. This is a code and contract review, not a claim that every asset received a new visual inspection or every source line received equal scrutiny.

| Module group | Paths and behavior checked |
| --- | --- |
| Runtime, storage and recovery | `apps/server/src/store.ts`, persistence/worker, HTTP/runtime/launch ownership, migrations, checkpoints and restore. Durable receipt, short transactions, bounded history, current Stop/deletion retention and uncertain-effect recovery. |
| Conversation and knowledge | `conversation/`, `knowledge/`, prompts and protocol contracts. Quiet intake, original spans, scoped attribution, retrieval/activation, index generations, imports, consolidation/undo, review trigger and call bounds, insight delivery, deletion and transfer preflight. |
| Work and tools | `work/`, `toolkit/`, scheduling and Windows native helpers. Task/child/resource authority, cancellation, retries, questions, sibling messages and artifacts, files/process ownership, browser handoff, document/image provenance, screen observation/input and explicit reminders. |
| Models and accounts | `models/`, `codex/` and model protocol/UI. Exact enabled routes, free ceilings, eligibility, no silent paid fallback, genuine CLI boundary, proposal mediation, native continuation, usage reconciliation and conflicting reports. |
| Devices and home move | `devices/`, home availability/migration/worker and desktop remote connection. Authenticated Tailscale pairing, host identity, independent pull cycles, verified files, conflicts, offline retry, erasure and stopped verified home transfer. |
| Self-change and installation | `self-change/`, desktop setup/bootstrap/runtime and engine selection, `scripts/build.mjs`, package/installer/source/tool bundling. Managed source/tools, candidate preservation, evaluator provenance, qualified build commit, staged byte verification, role-specific readiness and retained client updates. |
| Desktop and shared UI | Desktop main/IPC/preloads, conversation/local state, presentation/navigation, pinned artifact/toolkit windows, sharing and renderer views/components/styles. Bounded paging, selected-server response guards, drafts, view-only dismissal, review controls, insight/reminder receipts and distinct confirmed sync targets. |
| Documentation and shipped resources | Root context, ADRs, original-plan map, relevant guides, README/manual/system maps, imported prompts, schema metadata and packaged entries. Documentation does not turn fixture evidence into a physical-PC or live-account pass. |

## Findings and corrections verified

No blocking source defect remains from this pass.

One migration readiness defect was reported during review and corrected before the final check. ADR 0005 requires "unfinished work paused on arrival." Previously export paused existing tasks but copied pending interpretation jobs and queued runtime changes. Startup could process those retained requests without an explicit resume on the new host.

The final export now refuses pending or interpreting input at `apps/server/src/home-migration.ts:119`, queued engine changes at line 109, and unsettled module switches or provisional selection at line 111. It preserves the original requests. A fresh native SQLite probe verified that export rejects a pending input and that the input remains pending unchanged. These checks complement the existing unresolved-external-effect check at line 121.

Fresh source review also checked the rate-limit repair. `models/retry.ts` retains provider backoff. `WorkStore.recoverRateLimits` excludes paused, stopped, active, control-held and unreleased work. Interpreter retry state persists its next eligible time. Authentication and eligibility failures remain visible rather than entering automatic retries.

No unrequested autonomous external work was found. Automatic review has a restricted adapter set and durable call allowance. An insight cites selected current evidence and actual triggers; it is an observation and does not authorize a task. Explicit owner tasks retain their separate execution contract.

## Verification and limits

This reviewer bundled current source in memory, without rebuilding production outputs, and ran the real native SQLite tests. All 33 work, memory-review and memory-insight tests passed, including restart, Stop, rate limits, feedback derivation, erasure, and 1,000 seeds drained through 50 bounded batches. All five home-migration tests passed, including interrupted publication, retained model costs and relocated candidate worktree references. Persistence-worker fixtures used existing `dist/tests` helper binaries and schema files. The additional pending-input export probe passed using the freshly bundled store and migration code. These fixtures ran no owner task, model call or external owner action.

Existing native, managed-source, history, CLI, geometry and live-model evidence was inspected but was not all rerun by this reviewer. Root integration owns the final frozen-source suite and package acceptance. In particular, the physical second PC has not been installed or paired. A native fixture with system Git/npm removed from PATH establishes the installed infrastructure path; it does not establish a separate clean Windows VM or remote model-authored adoption.

Open acceptance remains distinct from missing code: physical two-PC disconnect/reconnect and remote self-change, final installed live server/desktop adoption, account-dependent provider eligibility, representative semantic quality and owner judgment. The Windows acceptance document also identifies unperformed hardware sleep/resume, composition IME and screen-reader checks. The waived second display is neither a blocker nor a claimed pass. This report does not close those issue gates or declare production quality.

## Final follow-up

The follow-up covers changes made after the initial report. No blocking source defect was found in these checks.

- `KnowledgeContext.expose` retains exact inspected record/revision and task identities in a private durable offer receipt. Knowledge lookups, task history, insights and tool results pass through it. The receipt survives compaction and further offers, stays separate from selected actionable evidence, and rejects stale task authority. Legacy erasure also scans retained model operation requests for explicit identities, without matching IDs inside ordinary prose.
- Toolkit unpacked files now belong to the task workspace and a receipt ties each run to its admitted attempt, coordinator PID and named Windows job. Startup recovery occurs under the coordinator OS lock. It requires confirmed job release and safe legacy-helper quiescence before removing interrupted copies. Recovery retains an uncertain application outcome. Database erasure and pending file cleanup refuse live ownership rather than declaring completion early.
- The task projection omits private model histories from ordinary HTTP, command responses and SSE. It preserves task identities, parent/dependency relationships, intent, revisions, questions, active timers, delivered file references and direct toolkit results. SSE checks a sequence-only cursor instead of loading a conversation snapshot.
- Reminder notices dispatch before insight lookup, so an insight HTTP failure cannot consume a reminder's claimed delivery without dispatching it. The real desktop negative test for repeated insight HTTP 503 responses was inspected and its passing result was reported by root integration; this reviewer did not rerun that native UI test.
- Home export additionally refuses incomplete local deletion cleanup. Pending/interpreting input, pending engine requests, unsettled module switches, provisional module selection and unresolved external effects remain export prerequisites. Refusal preserves their requests and does not invent retries or authorize work on the destination.

This reviewer freshly bundled the current activation, deletion, task-transport and home-migration test sources in memory. All 31 tests passed, including native SQLite, authenticated HTTP/SSE, 100/1,000 completed tasks, legacy compacted exposure, independent original sources and all eight home-migration cases. All 12 freshly bundled toolkit tests also passed, including actual Windows named-job probes, Stop, interrupted owner receipts and the next real coordinator's startup cleanup before authenticated erasure. Persistence workers, child-coordinator fixtures and native helper executables came from the existing `dist/tests` fixtures. These results do not substitute for the final frozen build or physical-PC acceptance.

## Installed skills follow-up

The owner requested conventional `SKILL.md` and skills.sh support on installed PCs. This review checked the frozen `work/skills.ts`, `LocalTools` discovery/read admission, work prompt, capability/development guides, pinned YAML dependency and `tests/skills.test.ts`. The conventional format, CLI target and installation roots were compared with [Vercel's official skills repository](https://github.com/vercel-labs/skills) and [CLI documentation](https://skills.sh/docs/cli).

No additional blocking Spec defect was found. Discovery returns metadata and exact package identities without injecting every skill body. Selected reads retain the owner/tool authority boundary and do not create capabilities described by a package. Project, global and configured roots support copied packages and junction installations. Managed Node/npm provide the documented installation route without requiring system npm. Skills execute on the server host; the guide explicitly requires reinstalling external packages after moving hosts.

The two races reported by the separate Standards review were corrected. Reads revalidate the manifest before and after reading a selected file. Catalog cancellation propagates rather than becoming a package error, and the tool adapter checks cancellation before returning success. This reviewer freshly bundled the frozen skill sources in memory and ran all 13 focused tests. They passed, including duplicate names, YAML semantics, progressive UTF-8 reads, stale identities, reference containment, long manifests with preserved timestamps, both mutation races and late cancellation.

These fixtures establish the local contracts. This reviewer did not install a live skills.sh package, run instructions from an external package, or perform a clean-PC installation. Final packaged-host acceptance remains with root integration. Thread integration was explicitly cancelled and is outside this follow-up.

## Commit message follow-up

The owner asked, "Also make Ada commit with a decent commit message beyond just Ada change uuid." This follow-up reviewed the frozen working changes after `464a925`, including the new real-Git tests. No concrete Spec defect was found.

Both staged server modules and complete engines forward the optional authored subject/body to the shared qualification path. The prompt requests wording based on the actual diff and observed evaluation. Qualification appends changed files, recorded checks and source/evaluation identities. It sends UTF-8 text directly to Git stdin with verbatim cleanup, so shell syntax and Markdown remain text. Existing saved proposals and omitted or null messages use a descriptive behavior/file fallback. Repeated qualification preserves the original commit. Qualification still checks the evaluated source fingerprint and requires packages built at that commit; the message change does not bypass those gates.

All six freshly bundled focused tests passed against real temporary Git repositories after the final Unicode correction. Their history checks covered authored UTF-8 text, literal shell syntax, original and retry commit identities, legacy callers, invalid-message rejection before staging, Unicode fallback and both tool schemas. The added regression verifies that lone high or low surrogates in either authored field fail before changing HEAD or staging source. The first reviewer run stopped during fixture setup because its bundle lacked the required build identity; the corrected runs supplied an explicit fixture identity. No production build or native helper changed. These tests establish the commit contract, not the editorial quality of every future model-authored message or live installed adoption.

## Setup overflow follow-up

The owner reported setup buttons overflowing the 700 by 650 window. This Spec follow-up checked the working changes after `55b1149`, including `scripts/test-setup-layout.mjs`, against the requested 700 by 650 and 620 by 590 layouts at 100% and 125% zoom. No concrete source defect was found.

The action has its own nonshrinking 44px row inside the centered content group. Hidden progress consumes no space. Responsive rules reduce decoration, and long errors use a bounded scroll area. The HTML retains the role inputs and action selectors; the installation renderer and backend remain unchanged.

This reviewer inspected the retained red and green logs, geometry and the smallest-window long-error screenshot. The packaged red run reproduces clipped or shrunken controls. The corrected source run records 20 role/progress/short-error/long-error/ready combinations with no geometry failures. At 620 by 590 and 125% zoom, progress and long-error states retain a 44px action and 24px bottom inset. The screenshot also shows readable roles, the first error lines and an unclipped keyboard outline.

No native window was launched by this reviewer while the installed observer was active. The green fixture substitutes source HTML/CSS into the packaged renderer and injects display states. It checks role selection admission, but does not perform installation. It explicitly resets error scrolling and supplies completion text, so its geometry results do not independently establish retry scroll behavior or role-specific ready transitions in the final installed package.
