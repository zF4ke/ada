# MCP runtimes

Ada can discover and call tools from explicitly enabled MCP servers. It uses the official TypeScript client and keeps Ada's task admission, operation history and cancellation around each call.

## Discovery and connection

`mcp_discover` without a server reads configuration and installed plugin metadata. It starts no process, opens no remote connection and returns no credential values. Installed plugin metadata does not enable that plugin.

Pass an enabled server ID to discover its current tool schemas. Ada connects on demand and returns the server identity, capabilities and instructions. Tools marked app-only are excluded from model calls. `mcp_call` checks arguments against the current schema before dispatch.

A connection belongs to one task and server. Repeated calls reuse it. Changed configuration replaces it. Each owned stdio process has a stable task/server job identity, returned with its results. After restart, recovery probes that job before releasing the interrupted operation. It never replays a lost call. Stopping or finishing a task closes its connections. Active calls participate in the pending-work check; an idle connection does not prevent completion.

## Configuration

The host registry is `mcp.json` in Ada's data directory. Source manifests and server credentials stay outside model prompts.

```json
{
  "version": 1,
  "servers": {
    "example": {
      "enabled": true,
      "url": "https://example.test/mcp",
      "headers": {
        "Authorization": "Bearer ${env:EXAMPLE_API_KEY}"
      }
    }
  },
  "plugins": [
    { "path": "C:/Plugins/example", "enabled": true }
  ]
}
```

Servers without `enabled: true` are unavailable. A configured enabled plugin can supply its server declarations. Portable `plugin.json` and `mcp.json`, legacy `.codex-plugin/plugin.json` and `.mcp.json`, wrapped `mcpServers` maps and bare server maps are supported. File references stay inside their package. `${PLUGIN_ROOT}`, `${CLAUDE_PLUGIN_ROOT}` and `${PLUGIN_DATA}` resolve to the package and its Ada-owned data directory.

Stdio servers use `command`, a structured `args` array, an optional absolute `cwd` and an optional `env` map. Executables resolve through the host tool environment. Standard npm and npx shims resolve to Node and their actual JavaScript entry rather than a shell command string. Other command scripts need an explicit interpreter. Discovery does not install missing runtimes. An enabled server's configured command may perform its own startup work.

HTTP servers use `url` and optional `headers`. HTTPS and loopback HTTP are supported. MCP protocol headers remain transport-owned. Headers, environment values and arguments may reference `${env:NAME}` or `${credential:name}`. The credential API stores the latter with Windows DPAPI. Values are resolved only at connection time and redacted from diagnostics and returned text. Image and audio bytes remain intact.

OAuth sign-in and the older SSE-only transport are not implemented. A connection that requires them remains unavailable with an actionable error. App-backed proprietary capabilities without a portable MCP declaration are not advertised as runnable MCP servers.

## Results and failures

Text, structured content and image content are preserved. A tool's error result reaches the model. A dropped response does not automatically replay a write: Ada reports that the call was dispatched and that the remote effect needs inspection. Confirmed cleanup returns a failed or cancelled operation so the model can continue investigating. Unconfirmed cleanup remains uncertain.

Stdio runs through Ada's owned Windows process tree. Cancellation terminates that tree and waits for cleanup proof. Each protocol message and diagnostic tail is bounded; a long-lived connection does not accumulate every reply in the process runner. Remote HTTP cancellation stops the client request, but cannot undo an action already accepted by the server.

## Verification

Fake-server checks exercise the real SDK over owned stdio and loopback HTTP, repeated calls, images, credential redaction, cancellation, cleanup, schema changes and follow-up after a dropped response. They start no real plugin, local model or inference service. These checks establish transport behavior, not compatibility with every external server or account.

Source: [runtime](../../apps/server/src/mcp/runtime.ts), [configuration](../../apps/server/src/mcp/discovery.ts), [owned transport](../../apps/server/src/mcp/stdio.ts). References: [official MCP client connection guide](https://ts.sdk.modelcontextprotocol.io/v2/clients/connect), Codex's checked-in reference parser at `artifacts/reference-codex/codex-rs/codex-mcp/src/plugin_config.rs` and `agent_plugin_config.rs`.
