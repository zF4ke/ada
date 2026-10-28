# Claude subscription route: feasibility

Checked 28 October 2026 against Claude Code 2.1.312 on the owner's PC, which is signed in with claude.ai on a Pro plan. No model call was made.

## What the terms allow

Anthropic's [legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance) separates two cases:

- Third-party apps may not offer claude.ai login, route requests through Free, Pro or Max credentials, or collect, store or intermediate Claude.ai credentials or session tokens.
- An end user may sign in to the unmodified Claude Code binary with their own subscription, including when another product runs Claude Code. The binary must run as published, with its built-in sign-in left intact.

The [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview) repeats that claude.ai login is not for third-party products. Advertised Pro and Max limits assume ordinary, individual use.

The usable shape for Ada is therefore the same as Codex: launch the owner's installed `claude` binary, which uses its own sign-in. Ada must never read `~/.claude/.credentials.json`, call the API with OAuth tokens or run a sign-in flow itself. A direct-API route with claude.ai tokens, as some open-source harnesses do, is not allowed.

## Technical fit

Headless Claude Code covers what the Codex route uses:

| Ada need | Claude Code mechanism |
| --- | --- |
| Only Ada's tools | `--tools ""` removes built-in tools. Ada's tools come from a loopback MCP server through `--mcp-config` with `--strict-mcp-config`. HTTP MCP configs accept headers, so each session gets its own bearer token. |
| Ada's instructions only | `--system-prompt-file` replaces the default prompt. `--safe-mode` and `--disable-slash-commands` keep the owner's CLAUDE.md, skills, hooks, plugins and memory out of Ada's sessions while keeping sign-in. `--bare` is unsuitable because it requires an API key. |
| One live process per task | `-p --input-format stream-json --output-format stream-json`. Interrupt is a control request and returns a receipt of cancelled queued input. |
| Erasure | `--no-session-persistence` keeps transcripts out of `~/.claude/projects`. Ada's journal stays the only copy, so a lost process restarts from Ada's history instead of `--resume`. |
| Models and reasoning | `--model` and `--effort`. The init handshake lists models with their supported effort levels. |
| Context and usage | Result messages report per-model tokens, `contextWindow` and `maxOutputTokens`. The cost figure is a list-price estimate, so Ada should show "Subscription", as it does for Codex. |
| Tool execution | Claude Code calls Ada's MCP tool and waits for its result. That matches the Codex live-proposal boundary: Ada validates, executes, journals and returns the canonical result. Cancellation during a call needs the same uncertain-release handling as Codex. |

## Open questions before building

1. Remaining allowance. The stream is documented to carry rate-limit events, but I haven't confirmed their fields on this version. One recorded session would settle whether the picker can show remaining allowance the way it does for Codex.
2. Startup cost. Each task process waits for the MCP server to connect, up to 30 seconds. A warm loopback server should connect almost at once, but this needs measuring.
3. Plan limits. Pro allows far less usage than the Codex plan, so long research tasks may hit the five-hour limit. Ada should surface that as a provider limit, without falling back to a paid route on its own.
4. Version pinning. Like Codex, Ada should qualify specific Claude Code versions and refuse an untested binary with a clear message, instead of downgrading the global install.

## Recommendation

It's feasible within the terms and fits Ada's existing route design. Build it as a sibling of `apps/server/src/codex/`, sharing the proposal and receipt boundary. Qualify it with a fake MCP client and a recorded stream first. Then make one small live call with the owner's approval, since it uses their plan's allowance.
