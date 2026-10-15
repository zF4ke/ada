import Ajv from 'ajv';
import { createHash } from 'node:crypto';
import { installedMcpPlugins } from './installed.ts';
import { readMcpConfiguration } from './discovery.ts';
import { WindowsProcess } from '../work/process.ts';
import { mcpProcessIdentity } from './ownership.ts';
import { McpFailure } from './errors.ts';
import { modelVisible } from './config.ts';
import { mcpConnector, type McpConnect } from './connect.ts';
import type { McpPeer, McpServer } from './types.ts';
import type { ToolExecution } from '../work/tools.ts';

type Session = { fingerprint: string; lifetime: AbortController; peer: Promise<McpPeer> };
async function releasePeer(peer: Promise<McpPeer>) {
  return peer.then(async connection => { try { return await connection.close(); } catch { return false; } }, error => !(error instanceof McpFailure) || error.released);
}
function metadata(server: McpServer) {
  const transport = server.transport;
  return { id: server.id, enabled: server.enabled, source: server.source, transport: transport.type,
    ...(transport.type === 'stdio' ? { command: transport.command, cwd: transport.cwd, argumentCount: transport.args.length, environmentNames: Object.keys(transport.env) }
      : { endpoint: new URL(transport.url).origin + new URL(transport.url).pathname, headerNames: Object.keys(transport.headers) }),
    ...(server.oauth ? { connectionRequired: 'OAuth sign-in is not connected in Ada.' } : {}) };
}
export class McpRuntime {
  private readonly sessions = new Map<string, Session>();
  private readonly closing = new Map<string, Promise<boolean>>();
  private readonly pending = new Map<string, number>();
  constructor(private readonly directory: string, private readonly connect: McpConnect = mcpConnector(directory), private readonly processes: Pick<WindowsProcess, 'probeReleased'> = new WindowsProcess()) {}
  hasPending(taskId: string) { return (this.pending.get(taskId) ?? 0) > 0; }
  async closeTask(taskId: string) {
    const existing = this.closing.get(taskId); if (existing) return existing;
    const entries = [...this.sessions].filter(([key]) => key.startsWith(taskId + '\0'));
    const completion = Promise.all(entries.map(async ([key, session]) => {
      this.sessions.delete(key); session.lifetime.abort();
      return releasePeer(session.peer);
    })).then(results => results.every(Boolean));
    this.closing.set(taskId, completion);
    try { return await completion; }
    finally { if (this.closing.get(taskId) === completion) this.closing.delete(taskId); }
  }
  async retainOnly(taskIds: Set<string>) {
    const stale = new Set([...this.sessions.keys()].map(key => key.split('\0')[0]!).concat([...this.closing.keys()]).filter(taskId => !taskIds.has(taskId)));
    return (await Promise.all([...stale].map(taskId => this.closeTask(taskId)))).every(Boolean);
  }
  async close() { return this.retainOnly(new Set()); }
  async recover(taskId: string, _attemptId: string, args: Record<string, unknown>): Promise<ToolExecution> {
    const server = typeof args.server === 'string' ? args.server : undefined;
    const processId = server ? mcpProcessIdentity(taskId, server) : undefined;
    const released = processId ? await this.processes.probeReleased(processId) : true;
    return { outcome: released ? 'failed' : 'uncertain', released, value: {
      error: released ? 'The MCP connection was reset after restart. Rediscover the server; inspect remote state before retrying a dispatched call. No call was replayed.' : 'MCP process cleanup is not confirmed. Its connection and remote effects are unknown. No call was replayed.',
      effectMayHaveOccurred: typeof args.tool === 'string', ...(server ? { _adaMcp: { server, processId } } : {}),
    } };
  }
  private async session(taskId: string, server: McpServer, authorize: () => Promise<boolean>) {
    const key = taskId + '\0' + server.id;
    const fingerprint = createHash('sha256').update(JSON.stringify(server)).digest('hex');
    const previous = this.sessions.get(key);
    if (previous && previous.fingerprint !== fingerprint) { previous.lifetime.abort(); const released = await releasePeer(previous.peer); if (!released) throw new McpFailure('The previous MCP server cleanup is unconfirmed.', undefined, false); this.sessions.delete(key); }
    let session = this.sessions.get(key);
    if (!session) {
      const lifetime = new AbortController();
      session = { fingerprint, lifetime, peer: this.connect(server, lifetime.signal, authorize, { taskId, processId: mcpProcessIdentity(taskId, server.id) }) }; this.sessions.set(key, session);
      void session.peer.catch(() => { if (this.sessions.get(key) === session) this.sessions.delete(key); });
    }
    return session;
  }
  async execute(taskId: string, _attemptId: string, name: string, args: Record<string, unknown>, signal: AbortSignal, authorize: () => Promise<boolean>): Promise<ToolExecution> {
    let peer: McpPeer | undefined, dispatched = false, connectionFailed = false, abort: (() => void) | undefined;
    this.pending.set(taskId, (this.pending.get(taskId) ?? 0) + 1);
    try {
      signal.throwIfAborted();
      const config = await readMcpConfiguration(this.directory);
      if (!await authorize()) return { outcome: 'cancelled', released: true, value: { error: 'MCP operation stopped before dispatch.' } };
      if (name === 'mcp_discover' && args.server === undefined) { const installed = await installedMcpPlugins(this.directory, signal); return { outcome: 'succeeded', released: true, value: { servers: config.servers.map(metadata), installedPlugins: installed.plugins, errors: [...config.errors, ...installed.errors] } }; }
      const server = config.servers.find(server => server.id === args.server);
      if (!server) throw new Error('Choose an MCP server returned by mcp_discover.');
      if (!server.enabled) { await this.closeTask(taskId); throw new Error('This MCP server is not enabled in Ada configuration.'); }
      const session = await this.session(taskId, server, authorize);
      abort = () => { session.lifetime.abort(); void this.closeTask(taskId); }; signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      peer = await session.peer; signal.throwIfAborted();
      const tools = (await peer.list(signal).catch(error => { connectionFailed = true; throw error; })).filter(modelVisible);
      if (name === 'mcp_discover') return { outcome: 'succeeded', released: true, value: { _adaMcp: { server: server.id, processId: mcpProcessIdentity(taskId, server.id) }, server: metadata(server), ...(peer.server ? { connection: peer.server } : {}), tools } };
      if (name !== 'mcp_call' || typeof args.tool !== 'string' || !args.arguments || typeof args.arguments !== 'object' || Array.isArray(args.arguments)) throw new Error('MCP call requires a discovered server, tool and argument object.');
      const tool = tools.find(tool => tool.name === args.tool);
      if (!tool) throw new Error('This MCP tool is unavailable or app-only. Discover this server again.');
      const validator = new Ajv({ strict: false, allErrors: true }).compile(tool.inputSchema);
      if (!validator(args.arguments)) throw new Error('MCP arguments do not match the current tool schema: ' + JSON.stringify(validator.errors));
      signal.throwIfAborted(); if (!await authorize()) throw new Error('MCP operation stopped before dispatch.');
      dispatched = true;
      const result = await peer.call(tool.name, args.arguments as Record<string, unknown>, signal).catch(error => { connectionFailed = true; throw error; });
      return { outcome: result.isError ? 'failed' : 'succeeded', released: true, value: { ...result, _adaMcp: { server: server.id, processId: mcpProcessIdentity(taskId, server.id) } } };
    } catch (error) {
      const released = connectionFailed || signal.aborted ? await this.closeTask(taskId) : !(error instanceof McpFailure) || error.released;
      return { outcome: !released ? 'uncertain' : signal.aborted ? 'cancelled' : 'failed', released,
        value: { ...(typeof args.server === 'string' ? { _adaMcp: { server: args.server, processId: mcpProcessIdentity(taskId, args.server) } } : {}), error: error instanceof Error ? error.message : 'MCP operation failed.', ...(error instanceof McpFailure && error.code !== undefined ? { code: error.code } : {}), ...(peer?.diagnostics() ? { diagnostics: peer.diagnostics() } : {}), ...(dispatched ? { effectMayHaveOccurred: true, retryGuidance: 'The call was dispatched. Inspect the remote state before retrying a write; Ada did not automatically retry it.' } : {}) } };
    } finally {
      if (abort) signal.removeEventListener('abort', abort);
      const count = (this.pending.get(taskId) ?? 1) - 1; if (count) this.pending.set(taskId, count); else this.pending.delete(taskId);
    }
  }
}
