# External project launchers

Apps can open independent installed programs and their source folders. Cloak and Vox stay in their existing locations, keep their own settings and run independently of Ada. They are not imported as versioned Ada toolkit programs.

The host-local registry is `external-projects.json` in Ada's data directory. Each entry keeps its source root separate from its installed executable, structured arguments, working directory, capabilities and relative documentation paths. The catalog checks which locations exist without launching anything.

The Apps view labels these entries **On this PC**. Open launches the registered executable. Source folder opens the existing repository. A missing executable leaves source access available and shows that the app is unavailable. Launch status means Windows accepted the executable launch, not that the application's internal work succeeded.

Ada reads capabilities and source locations on demand. This avoids adding project documentation to every model prompt. A paired desktop's launchers describe that desktop; server tool discovery describes the server host. They may be different PCs.

Vox already owns vocal effects, audio device routing, monitoring and explicit recording. Its virtual microphone or a focused bridge adapter can support future Ada audio integration. The launcher does not enable its microphone, start recording or copy its engine into Ada. Cloak keeps its existing Git and OneDrive behavior; opening it does not move a repository.

Fake launch tests verify exact executable and argument dispatch, missing targets, unregistered IDs and source boundaries. A native UI fixture checks structured actions, failure feedback, button spacing and narrow/wide layouts without opening either real app.

Source: [catalog](../../apps/server/src/toolkit/external-projects.ts), [launcher](../../apps/server/src/toolkit/external-project-launch.ts), [desktop controls](../../apps/desktop/src/renderer/external-projects.tsx).
