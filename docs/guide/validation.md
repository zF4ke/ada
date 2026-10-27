# Verification and known limits

A passing build is useful evidence. It does not establish that a provider answered correctly, a task met its goal or a UI looked right.

Use the [quality standard](../quality.md) to choose checks. Release-specific counts and artifacts belong in the verification report attached to [Releases](https://github.com/zF4ke/ada/releases).

## What the checks cover

| Area | Evidence |
| --- | --- |
| Conversation | Fake-model recovery from rejected reads, retained errors, Stop and pending-input races |
| Task execution | Real persistence, admission, continuation, completion and owned-process fixtures |
| Background cleanup | Release-flag checks avoid loading full task histories; revision changes and unreleased operations still prevent cleanup |
| Semantic memory search | Indexed projection lookups, exact ranking comparisons, eligibility checks, deleted-source exclusion and segment coverage |
| Context storage | Real model admissions and readers, shared blocks after edits, exact recovery, conversion restart, rollback, corruption rejection, erasure, encrypted copies and file reclamation with sparse rowids |
| Task follow-ups | Completed answers remain intact; inherited context reaches the model as evidence, with five-candidate/target/revision guards, shared snapshots, scoped journal reads, reopen and erasure |
| External history | Thirty-day/all-history ranges, message search, cursors, deduplication and multi-page imports |
| Import authorization | Real activation checks for own writes, unrelated guidance, Stop and steering |
| Artifact runtime | Actual DOCX/PDF/XLSX/PPTX creation, independent content checks and rendered pages |
| UI | Real Electron renderer with sample data, computed typography, narrow layouts, full-window task threads, Markdown file links, persistent auto-hide controls and accessibility audits |
| Packaging | Startup, source integration, replacement and owner-data preservation |
| Data protection | Keyed database opening and copies, interrupted encryption, tampering, password recovery, retained drafts and packaged recovery UI on disposable data |

Local-model protocol tests use fake servers. They do not load a real model or start LM Studio's daemon.

Google Calendar and Tasks checks use fake OAuth and HTTP responses, real Windows credential protection and the actual Settings renderer. Current native checks cover 460px and 760px, icon alignment, read/write consent routing and unchanged typography. Protocol checks cover separate API failures, read-only grants, permission upgrades and downgrades, pagination, token refresh, Stop, conditional edits, read-back verification and interrupted-write recovery. The owner reported a successful live Tasks search for BG Expansion. Write access still requires explicit Google consent, and no live Google entry was changed for qualification.

The manual has 18 editable diagrams and a 43-page PDF. The release review inspects every exported figure and rendered page. Browser exports retain the source SVG hash so a stale image cannot satisfy that review.

Sync progress checks use two real persistence workers and loopback HTTP. They cover both directions, streamed byte counts, a delayed merge, failure, repeat transfers and an older peer without progress receipts. A dated-history test checks original source dates, revision identities, validity ranges and Memory ordering through repeated exchanges and a database reopen. The Devices renderer is checked at 460px, 740px and 900px. These fixtures do not establish transfer performance between two physical PCs.

After building, `node scripts/test-conversation-dismissal.mjs` checks Archive and Restore in a disposable native desktop with fake server data. It covers standalone completed and failed answers, individual and bulk dismissal, persistence over reopen, history search and pagination, ordinary inputs, dreaming findings and reduced motion at 460px and 760px. It checks one-line task links, mouse and keyboard navigation to the correct thread, and focus return on close. It compares computed reply typography and saves screenshots under `artifacts/conversation-dismissal/`. The fixture stays outside the owner's work area and never requests inference.

## Distinguish these outcomes

- A contract test checks how Ada handles a request or failure.
- A rendered check shows the actual UI or generated page.
- A live route check shows one observed provider interaction.
- An installed check shows which build is running and whether data survived.

None proves every configuration. Keep the test conditions with the result.

## Current limits

The 0.10.1 installed check confirmed a fresh desktop startup and server health after updating an existing installation. Enabling encryption on that owner's retained content remains a separate action. Encrypted whole-home moves now have disposable-directory, native key-rebinding, interrupted-publication and private worker checks. A physical second-PC run remains separate qualification. See [Data protection](data-protection.md).

Discord reads, rate limits, scoped search and explicit note capture use fake transport responses, including a loopback HTTP wire test and native Windows credential protection. These checks never accessed a live account. The connection's coverage limits are in [Discord](discord.md).

Codex tool registration and inline screenshot delivery were checked with the real 0.163.0 CLI and a fake HTTP provider. This establishes the protocol behavior, not live model reasoning quality.

Native screen controls compile and have protocol and key-mapping checks. Window inventory and accessibility output were exercised in an isolated fixture. Rich live input qualification depends on Windows granting the selected fixture foreground focus; a denied focus attempt must send no input to another window. The release report records the final native result.

Mixed-monitor scaling, protected desktops and every external application's behavior are not comprehensively tested. Actual speaker output and OS toast visibility are separate from notification-ledger tests.

Image generation, editing, transcription and speech have a shared API integration. Protocol tests use fake HTTP providers; the owner must configure and qualify an actual media account. A live Excel add-in connection is not implemented. Discovering native skill files does not provide those accounts or tools.

Model answer quality and repeated task-completion performance need representative runs. Keep measuring them rather than treating a larger tool catalog as proof of intelligence.

The [post-install latency investigation](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/research/computer-use-latency-2026-10-17.md) profiles the ten-minute Paint task, identifies full-history reads in routine scheduling and reply readiness, and records two controlled loop benchmarks. The history-heavy synthetic workload improves by about tenfold with fake models. That result measures Ada's loop overhead; a live task speedup remains unqualified.

Monitoring waits have coordinator checks for restart, concurrent work and Stop/Pause. The [interaction investigation](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/research/computer-use-efficiency-2026-10-17.md) separates older-build traces from current-source fixes and records a read-only database benchmark. The [voice comparison](../testing/conversational-voice.md) contains eight synthetic cases per variant. Both variants were restrained there; this small sample does not establish natural long conversations or owner preference.

Computer-use feedback has adapter regressions and a real owned-helper check on a private desktop. They cover visibility between actions, a target marker, quiet waiting, cancellation, helper loss, cleanup, window styles and unchanged focus and pointer position. Rendered images use the same RGBA frame supplied to the native layered window, including a narrow layout with simulated 150% scaling. The appearance check composites all states over dark, light and saturated backgrounds and renders the high-contrast fallback. These checks do not establish physical mixed-DPI behavior or exclusion from every live capture path. See the [feedback investigation](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/research/computer-use-feedback-2026-10-17.md).

The [native background report](../testing/background-workspace.md) checks real state changes in WinForms, WPF, Chrome, Edge and Electron fixtures. Isolated VS Code editing saved an exact Unicode document through an attached workspace. A copied native Discord with a new signed-out profile accepted an exact synthetic email value without submission. Authenticated workflows, independent clipboard, real hover and general background dragging remain unqualified or unsupported. No VM backend is included. Fixture timings measure the adapter, not model latency or end-to-end task completion.

The existing-window expansion also verifies attachment, accessibility value replacement, toggle, invocation, selection and range changes in a disposable WinForms app. Both that app and an unrelated app survive detaching. Accessibility scrolling changes actual Chromium and Electron state. These fixtures use no owner input. Task admission serializes operations on the same attached process.

Brief foreground interaction has transport regressions and 46 native policy, delayed-input and partial-cleanup checks plus five production refusals. A separate explicit live check uses the production helper on the input desktop. It verifies exact Unicode text, a real modifier chord, click and drag, focus and pointer return, cancellation restoration, an already-foreground target and yielding to a simulated new foreground choice. It collects no owner text and performs no account actions. The [background workspace report](../testing/background-workspace.md) separates these shared-input measurements from private background checks.

Markdown code blocks use a monospace font without syntax highlighting. Raw HTML and remote images are disabled. Relative file links resolve only to unambiguous delivered task files, and every opened file still passes the recorded hash and byte checks.

The [action-evidence comparison](https://github.com/zF4ke/ada/blob/eac514003716afcee3920f24cc680a26ad0b8323/docs/research/computer-use-action-evidence-2026-10-17.md) checks fresh images after accepted input, capture failures, restart and retained receipts. A four-input fake workflow uses seven model calls instead of eleven, with five image checks in both versions. A private native fixture checks owned rendered states and production identity refusals without host input. Live Paint completion time remains unqualified.
