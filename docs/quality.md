# Ada's quality standard

<p align="center"><img src="images/banners/quality.png" alt="Layered checks leading to an observed, verified result" width="800" /></p>

Ada should finish useful work without making its owner manage every step. More tools do not establish that it can.

This standard comes from repeated failures during development: lost errors, stalled tasks, missing results, expensive detours and updates declared complete before the owner could use them. Use it when designing a feature and when reviewing its result.

## What good looks like

**Finish the request.** Check the original goal and later corrections. A successful command, child task or build is one piece of evidence, not completion of the whole job. Return to the conversation with an answer tailored to the owner's question.

**Investigate before giving up.** Supply precise errors and useful starting paths. Let the model read the failed call, current source and retained results. When an approach fails, change it. Repeating the same rejected call is not persistence.

**Keep progress understandable.** Show the actual stage, supplied reasoning, elapsed time and a working Stop action. Explain a retry's cause and delay. A long operation needs visible progress; an empty "Thinking" panel is not enough.

**Keep context recoverable.** Preserve original requests, corrections, tool arguments and durable results. Compact older working material through references that can retrieve the exact evidence. Test screenshots, large results, restart and continuation together.

**Use resources deliberately.** Default supporting image work to the task's model. Choose another route for a concrete capability or quality need, with available cost evidence. Use progressive tool and skill discovery instead of inserting every schema and manual into every call.

**Judge the result.** Check the file, rendered screen, model response or adopted runtime that the owner will actually use. A hash proves identity. It does not prove a useful image or a correct answer.

## Release checks

| Change | Required evidence |
| --- | --- |
| Conversation or tool dispatch | A rejected call reaches the model with useful detail and can recover. No partial response executes actions. |
| Task completion | Pending corrections, Stop and unfinished original work are respected. The owner gets a relevant answer. |
| Context or compaction | Exact evidence remains retrievable after handoff and restart. Native continuation frames remain valid. |
| Import or memory writes | Stable identities, interruption recovery and real activation checks. A task's own writes must not stop its next step. |
| Provider or model route | Correct native request shape, failure classification, cancellation and tool continuation. No silent paid fallback. |
| UI or desktop control | Rendered empty, populated and failed states, narrow and normal layouts, keyboard behavior and observed result. Compare computed typography with neighboring controls and reuse the design system. |
| Generated artifact | Independent content checks and a rendered inspection when layout matters. |
| Self-change or packaging | Current source is included, checks pass, installed runtime identity matches, and owner data survives. |

Use fake providers and disposable data for protocol checks. A live run can add evidence about a real route, but cannot replace deterministic failure tests. Never start a local model automatically.

## Catch the same class of bug

Keep a regression at the level where the failure happened.

| Earlier failure | Prevention |
| --- | --- |
| Only `invalid_input` survived | Preserve deliberate error detail across worker and model boundaries. |
| A tool result was omitted and could not be recovered | Retain an exact result and a tested retrieval reference. |
| Completion raced a new owner message | Reconcile pending input before terminal completion and publication. |
| Imported messages invalidated their own task | Test a multi-page import with the real activation and authorization code. |
| A screenshot used an unnecessarily expensive route | Test inherited model selection and isolated supporting sessions. |
| A model kept waiting with no useful feedback | Test phase, retry reason, countdown, cancellation and visible tool progress. |
| A build passed but the UI was wrong | Inspect the running interface at the size the owner uses. |

## Measure efficiency honestly

Record model calls, tool calls, input size, elapsed time and outcome for a fixed task. Compare the same task on the same route and hardware before calling a change faster.

Investigate repeated searches, empty polling, growing prompts, stale-context loops and long synchronous work. Put budgets beside the responsible policy or fixture. Do not invent one deadline or output limit for every model and task.

## Before calling it done

Confirm the requested behavior, relevant checks and actual adoption. State any unverified part precisely. Preserve the owner's work and leave a clean handoff.

New capabilities must meet this standard. They do not get a pass because they increase the tool count.
