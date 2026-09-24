# Local runtime and revisioned state

Status: selected implementation direction under the owner's authorization for routine technical choices; validation gates remain explicit.

Ada uses its own TypeScript task coordinator in a local Node server independent of the Electron client. SQLite holds current task state, a transition journal, pending operations, and revisioned knowledge; managed files hold large assets. Related changes commit through one private persistence interface. This supports continuity and atomic correction delivery without requiring microservices, full event sourcing, or another agent harness.

Knowledge keeps source evidence, contextual interpretations, relationships, and experience distinguishable within shared identity/revision infrastructure. Lexical and semantic indexes are replaceable derivatives, not source authority. The graph view reads meaningful relationships without requiring a graph database. Exact semantic search over eligible records is the initial correctness reference; scaling evidence may justify changing the index implementation without reducing memory behavior.

The standalone Node runtime avoids coupling server-native storage binaries to Electron's embedded runtime. Live data stays outside the repository's OneDrive folder. The selected package versions, compatibility evidence, and contingencies are in the runtime design and linked storage investigation. A runtime rollback preserves current compatible data; data restoration reconciles newer stop/deletion markers and external-action observations before rescheduling.
