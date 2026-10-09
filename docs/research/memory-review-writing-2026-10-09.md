# Memory review writing, October 9

The owner reported that a completed review summary was unreadable. It named an unexplained startup note, included a revision UUID and used phrases such as "seed revisions", "causal credit" and "referent". The actual note was a September 28 message about making Ada start when Windows starts. A reader could not identify it from the summary alone.

Read-only inspection confirmed that the installed native request contained the complete shared `writing.md`. The review instructions also requested an account of checked evidence and told the model to cite operation IDs without specifying the evidence field. Those instructions encouraged an internal audit summary despite the general writing guidance. Prompt inclusion did not establish that the text was understandable.

The fix clarifies owner-facing fields in the shared writing guidance. Summaries name the actual work or notes, explain what changed and omit unrelated bookkeeping. The review prompt and `finish_task` description put operation IDs in the existing evidence field. Exact reference validation and retained history are unchanged. This does not run a second model to rewrite each answer, filter punctuation after generation or rewrite original quotations.

## Genuine check

A disposable automatic review used production review code, native Codex GPT-6.1-Sol medium and two synthetic monthly-report preferences. It completed in eight calls and 126.211 seconds. The model retained a relationship with exact original evidence, reported a connection and finished with successful operation IDs in its structured evidence. Its summary began:

> Connected the two Alder report preference notes: monthly totals should sit side by side in compact tables with readable labels.

It added a qualification about keeping the connection specific to that report. The summary and reported insight contained no internal UUID. Original source evidence stayed intact. This qualifies one readable native outcome, not universal model compliance or a change to the owner's relationship count. The [earlier owner review](owner-requested-dreaming-2026-10-09.md) remains a separate measured outcome.

Typecheck and twenty existing memory-review, insight and relationship-persistence checks passed. Readability depends on model behavior, so a text-matching unit test would not prove this fix. The confusing owner output is the observed baseline; the genuine synthetic review is the behavioral check. Local inference and owner memory writes were not used for qualification. Full synthetic receipts are retained in ignored local artifacts.

The updated package passed cold, warm and concurrent login checks and was installed on the owner PC. Authenticated runtime verification reported healthy on `80216ba`, with no runtime failure or maintenance state. Preservation checks confirmed the selected Codex route, local model settings, encrypted credentials and all 72 saved conversation inputs. The completed owner review stayed completed. This installation changes future requests; it does not rewrite its earlier summary or add relationships to owner memory. The published 0.6.2 installer predates this subsequent prompt fix.
