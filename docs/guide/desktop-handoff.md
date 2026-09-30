# Continue Ada on another Windows PC

Clone the private repository on the desktop with the same GitHub account. Keep the clone outside a OneDrive folder if OneDrive is failing to sync source files. Git carries source code, diagrams, and guides. It does not carry the local database, saved credentials, screenshots, or running tasks. Do not sync a live SQLite data directory between PCs.

```powershell
gh repo clone zF4ke/ada
cd ada
npm run install:dependencies
npm run build
npm start
```

Use Node 24.21.x on Windows x64. The [server setup guide](server-setup.md) covers the installer, portable package, detached server, local endpoint, and data movement. The desktop and server currently run on the same PC. There is no remote endpoint setting yet. Sign in to Codex and reconnect provider keys on the new PC; DPAPI credentials do not travel with the clone.

## Start a new Codex thread

Point the new thread at this repository and ask it to read `AGENTS.md`, `CONTEXT.md`, the three ADRs in `docs/adr/`, this handoff, the [development guide](development.md), and the relevant feature guide before changing code. The [system map](../architecture/system-map.md) and [component reference](../architecture/components.md) connect the processes and data flows to source files. GitHub Issues contain remaining acceptance work. `docs/notes/session-review-2026-09-26.md` records the OpenCode session's claims but describes its final batch as uncommitted; commits `cabcd41` and `723eab1` later shipped that batch as version 0.4.0.

## Current architecture

Ada owns the local conversation, knowledge store, task coordinator, operation admission, cost ledger, and toolkit. The Electron renderer talks through a narrow preload bridge to a local authenticated server. The server stores task and knowledge state in SQLite through a persistence worker. Each task keeps its own model context and can continue independently of the visible conversation. Checkpoints protect local state changes; they do not reverse external actions.

The default model roster is small and explicit. OpenRouter is the baseline direct API route, Codex uses a signed-in subscription through app-server, and free Muse Spark can run through the installed OpenCode CLI. Direct Zen free calls still return HTTP 403 for Ada. The genuine CLI worked on 26 September 2026. Ada parsed one live tool proposal and its continuation, but OpenCode built-ins remain outside Ada's admission boundary. Treat that route as experimental and read [ADR 0003](../adr/0003-opencode-cli-is-an-experimental-model-route.md) before changing it. Prices, free eligibility, account access, and accepted data-use policy can change and need fresh checks.

The owner wants a compact Raycast-like dark client with selective Apple-like material depth. The September 26 review reduced glass inside content and made narrow model rows more compact. The written [design system](../design/design-system.md) governs further changes. The owner's visual approval on the desktop still matters; automated layout and accessibility checks cannot establish taste or acrylic contrast on every wallpaper.

## Review findings from the OpenCode work

The OpenCode session produced a PDF manual, 13 draw.io canvases, a per-user installer, server shutdown for upgrades, a paid Muse Spark choice, the free CLI route, images, tool proposals, and version 0.4.0. Its fixture and native tests passed at the time. This review found that CLI tool continuations omitted structured calls, generated call IDs repeated between attempts, data-URL images had no size cap, and remote images loaded the whole response before checking size. It also found that the embedding short-batch fallback retried malformed responses and discarded retry usage. Those defects now have fixes and focused regression tests. The CLI built-in event check remains a known architectural limit, not a resolved safety guarantee.

The isolated live checks in this review returned a $0 Muse Spark completion and a validated `add_numbers(3, 4)` tool proposal. The completion included an unwanted preamble, so do not depend on exact text. The owner data server was started for these checks because its saved descriptor was stale; the existing route, model choice, notes, and tasks were not replaced. The Zen data-use acceptance was updated to the currently published revision before the check. The provider's published terms still say Meta may train on prompts and replies sent to the free contributor model.

## Verification and open work

Run `npm run typecheck`, `npm test`, and the native checks in [development](development.md) after code changes. Package into `release/Ada-verification` for layout work instead of replacing the owner's installed app. The PDFs and diagrams are generated artifacts; rebuild them after changing their source guides. The [validation guide](validation.md) distinguishes fixture coverage, live evidence, and open hardware or owner-acceptance work.

Version 0.6.0 adds remote clients and periodic knowledge sync over Tailscale, separate server management, and component-aware Setup. See [Devices and sync](../devices.md). Credentials, executable tasks, checkpoints, and self-change releases do not sync. The experimental OpenCode route uses a before-execution hook in the qualified client and isolated per-attempt configuration. It is not an operating-system sandbox. See [ADR 0003](../adr/0003-opencode-cli-is-an-experimental-model-route.md).
