# Continue Ada on another Windows PC

Install Ada to run it. A source clone is optional because installed servers can prepare their own managed source and build tools for evaluated self-change.

For two independent PCs, install both components on each and pair them over Tailscale. [Knowledge sync](../devices.md) transfers retained knowledge and files while keeping execution local. To replace the PC that owns existing tasks, use [Move this server](moving-server.md).

Model sign-in and protected API keys need setup on the new PC. Do not copy a live SQLite data folder or machine-bound credentials.

## Development checkout

```powershell
gh repo clone zF4ke/ada
cd ada
npm run install:dependencies
npm run build
npm start
```

Use Windows x64 and Node 24.21.x. Keep the checkout outside OneDrive if it interferes with builds or Git worktrees.

Start a coding session by reading `AGENTS.md`, `CONTEXT.md`, the relevant ADRs, and the [development guide](development.md). [System maps](../architecture/system-map.md) identify the implementation paths. [GitHub Issues](https://github.com/zF4ke/ada/issues) track acceptance work.

## Runtime contracts

The server owns knowledge, task execution, admission, tools and accounting. The Electron client uses an authenticated local or paired remote server through a narrow preload bridge. Each task retains its own context and Stop intent. Checkpoints restore local records, not actions already performed outside Ada.

Self-change records an evaluated source commit and adopts its verified build. Concurrent candidates must incorporate the current base before adoption. [Recovery](recovery.md) explains runtime selection and source history.

The experimental OpenCode connector uses a verified before-execution hook. It is not an operating-system sandbox. Read [ADR 0003](../adr/0003-opencode-cli-is-an-experimental-model-route.md) before changing that boundary.

## Check a change

Run typecheck, source tests and the affected native checks in [development](development.md). Use disposable `ADA_DATA_DIR` data. Package verification separately from the owner's installed app.

Follow the [design system](../design/design-system.md) and inspect the real interface. [Verification](validation.md) records measured behavior and hardware limits. The [original plan map](../architecture/original-plan-status.md) distinguishes implemented memory mechanisms from broader ideas.
