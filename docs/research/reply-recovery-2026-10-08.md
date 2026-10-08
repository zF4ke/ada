# Reply recovery and thinking feedback

The owner's writing.md message was finally handled on 2026-10-08 at 18:17:19 UTC. The recent run contained two schema rejections followed by one successful interpretation. Both rejections concerned a missing `knowledge[0].content.scope.mode`. Rejected proposals executed no tools. The successful transaction produced one reply and one retained statement, with no new task.

The three calls took about 29, 28 and 30 seconds. Each rejection was followed by an unnecessary 60-second wait. Conversation recovery calculated backoff from the total number of interpretation attempts ever recorded for that source. This included failures and projection changes from earlier builds. Semantic corrections also used that connection backoff.

Corrections now continue immediately. A persisted consecutive connection-failure counter controls transport backoff and resets after a successful response, semantic correction or route change. Provider rate-limit deadlines remain honored. Task recovery follows the same distinction. Retry progress identifies the cause instead of showing only a generic countdown.

The successful GLM response included 3,691 characters of plaintext reasoning. Previously Ada kept native reasoning in the continuation but exposed only its phase. Active progress now includes documented reasoning text or summaries, shown in an animated expandable reader. Encrypted blocks, signatures and unknown fields remain excluded. Native continuation stays intact. Display storage has a named size bound and labels truncation; it does not cap model generation.

Regression tests reproduce corrections after nine prior attempts, recovered transport counters, counter resets, native reasoning extraction, opaque-field exclusion, coalesced persistence and progress scoping. Fake desktop checks cover expansion, live updates, retry explanations and a provider that supplies no reasoning. No local model was loaded.

These changes remove Ada's added correction waits and improve feedback. They do not guarantee that every provider response satisfies Ada's tool schema or that the provider itself answers immediately.
