import { buildIdentity } from '../build-identity.ts';
import { mkdir } from 'node:fs/promises';
import { mcpFailure } from './errors.ts';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { OwnedMcpTransport, resolveMcpCommand } from './stdio.ts';
import { McpCredentials } from './credentials.ts';
import { processEnvironment } from '../work/process.ts';
import { mcpPolicy, type McpServer, type McpPeer, type McpResult, type McpTool } from './types.ts';

export type McpConnect = (server: McpServer, signal: AbortSignal, authorize: () => Promise<boolean>, ownership: { taskId: string; processId: string }) => Promise<McpPeer>;
export function mcpConnector(directory: string, credentials = new McpCredentials(directory)): McpConnect {
  return async (server, signal, authorize, ownership) => {
    if (server.oauth) throw new Error('This MCP connection requires OAuth sign-in. Ada does not have an OAuth connection for this server yet.');
    if (server.dataDirectory) await mkdir(server.dataDirectory, { recursive: true });
    const secrets: string[] = [];
    const resolveMap = async (values: Record<string, string>) => Object.fromEntries(await Promise.all(Object.entries(values).map(async ([key, value]) => { const resolved = await credentials.resolve(value); if (resolved !== value || /token|secret|password|key|authorization/i.test(key)) { secrets.push(resolved); if (/^Bearer /i.test(resolved)) secrets.push(resolved.slice(7)); } return [key, resolved]; })));
    if (server.transport.type === 'streamable-http') secrets.push(...new URL(server.transport.url).searchParams.values());
    const client = new Client({ name: 'Ada', version: buildIdentity.version });
    let transport: OwnedMcpTransport | StreamableHTTPClientTransport;
    if (server.transport.type === 'stdio') {
      const env = await resolveMap(server.transport.env);
      const command = await resolveMcpCommand(await credentials.resolve(server.transport.command), { ...processEnvironment(directory), ...env });
      const args = await Promise.all(server.transport.args.map(async value => { const resolved = await credentials.resolve(value); if (resolved !== value) secrets.push(resolved); return resolved; }));
      transport = new OwnedMcpTransport(directory, { executable: command.executable, args: [...command.arguments, ...args], cwd: server.transport.cwd, env }, signal, authorize, ownership.processId);
    } else transport = new StreamableHTTPClientTransport(new URL(server.transport.url), { requestInit: { headers: await resolveMap(server.transport.headers) } });
    const redact = (value: string) => secrets.filter(Boolean).reduce((value, secret) => value.replaceAll(secret, '[redacted]'), value);
    const redactValue = (value: unknown): unknown => {
      if (typeof value === 'string') return redact(value);
      if (Array.isArray(value)) return value.map(redactValue);
      if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
        key === 'data' && 'type' in value && ['image', 'audio'].includes(String(value.type)) ||
        key === 'blob' && 'mimeType' in value && ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].includes(String(value.mimeType))
          ? item : redactValue(item)]));
      return value;
    };
    const close = async () => { try { await client.close(); return !(transport instanceof OwnedMcpTransport) || transport.released; } catch { return false; } };
    try { await client.connect(transport, { signal, timeout: mcpPolicy.requestTimeoutMs }); }
    catch (error) { const released = await close(); throw mcpFailure(error, redact, released); }
    return {
      server: redactValue({ identity: client.getServerVersion(), capabilities: client.getServerCapabilities(), instructions: client.getInstructions() }),
      list: async signal => { try { return redactValue((await client.listTools({}, { signal, cacheMode: 'refresh', timeout: mcpPolicy.requestTimeoutMs })).tools) as McpTool[]; } catch (error) { throw mcpFailure(error, redact); } },
      call: async (name, args, signal) => { try { return redactValue(await client.callTool({ name, arguments: args }, { signal, timeout: mcpPolicy.requestTimeoutMs })) as McpResult; } catch (error) { throw mcpFailure(error, redact); } },
      close, diagnostics: () => transport instanceof OwnedMcpTransport ? redact(transport.diagnostics()) : '',
    };
  };
}
