## Agent skills

### Issue tracker

Track issues and specs in GitHub Issues. Before issue operations, read `docs/agents/issue-tracker.md`.

### Triage labels

Use the five default triage labels. Before triaging or labeling issues, read `docs/agents/triage-labels.md`.

### Domain docs

Use a single root `CONTEXT.md` and `docs/adr/`. Before exploring the codebase, read `docs/agents/domain.md`.

### Model prompts

Keep reusable model instructions in `resources/prompts/*.md` and import them as text. Before adding or changing a prompt, read `resources/prompts/README.md`. Keep the shared writing guidance in one file rather than copying it into each prompt.

### Development output

Before creating or trimming test installations, build copies or other development artifacts, read `docs/agents/artifacts.md`.

### UI changes

Before changing the desktop UI, read `docs/design/design-system.md` and the applicable personal-ui skill. Reuse neighboring components and semantic tokens. Compare computed typography and inspect the rendered result at narrow and normal widths. Use `node scripts/test-markdown-settings.mjs` for Settings typography, Markdown readers and auto-hide behavior after building the candidate.

### Local model testing

Use fake servers for local-model protocol tests and read-only inventory for hardware inspection. Never load local models or start real local inference automatically, including tests, UI checks and background qualification. The owner loads models manually in LM Studio. Do not enable or bypass just-in-time loading to make a check pass.

Read inventory through `GET /api/v1/models` only while the owner's server is already running. Avoid `lms ps` for inspection because it can start LM Studio's daemon. An unavailable server stays unavailable during checks.
