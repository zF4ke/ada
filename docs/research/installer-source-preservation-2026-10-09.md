# Installer source preservation

An installer can wait for the desktop to close while Ada independently adopts another source change. Checking source integration only when packaging is insufficient. The later installer could replace the application and reset the selected runtime without including that new change.

The package now records the built commit, its Git ancestors and any adopted commits whose equivalent changes the existing packaging check proved integrated. This evidence is bound to the packaged runtime's commit. A stale compiled runtime cannot claim the current checkout's ancestry.

The installer reads the sealed source identities of selected runtime and engine releases before requesting shutdown, then checks again after shutdown. Unsupported commits, changed seals, malformed evidence and mismatched builds reject installation before copying or replacing files. The installed application, release selections and owner data remain intact. A package without integration evidence is accepted only when there are no adopted releases to preserve.

The earlier shutdown fallback also had a race. An HTTP 404 from an old server left that server running, yet Setup could continue if its executable lived outside the installation directory. It could adopt another change during the copy. Setup now rejects that unsupported shutdown before replacement. It does not kill the server. A successful modern shutdown freezes adoption before the second source check.

The source check lives in `apps/desktop/src/setup/source-preservation.ts`. The installer calls it without importing or running the selected release. Four focused tests cover both release kinds, a new adoption between checks, malformed and mismatched package evidence, changed seals and the legacy absence case. Typecheck passed. The native installer fixture supplies a sealed source commit and checks that unsupported shutdown preserves the old application and live server.

A rejected post-shutdown check can leave the server stopped. Opening the preserved desktop starts it again. This change does not claim automatic recovery from every installer failure or qualify every behavior of the merged application.
