export const mcpPolicy = { maximumConfigBytes: 262_144, maximumServers: 64, maximumMessageBytes: 16_000_000, diagnosticCharacters: 8_000, requestTimeoutMs: 60_000 } as const;
export type McpServer = {
  id: string; enabled: boolean; source: string; oauth?: boolean; dataDirectory?: string;
  transport: { type: 'stdio'; command: string; args: string[]; cwd: string; env: Record<string, string> }
    | { type: 'streamable-http'; url: string; headers: Record<string, string> };
};
export type McpConfiguration = { servers: McpServer[]; errors: { source: string; message: string }[] };
export type McpTool = { name: string; description?: string; inputSchema: Record<string, unknown>; outputSchema?: Record<string, unknown>; _meta?: Record<string, unknown> };
export type McpResult = { content: unknown[]; isError?: boolean; structuredContent?: unknown; [key: string]: unknown };
export type McpPeer = { server?: unknown; list(signal: AbortSignal): Promise<McpTool[]>; call(name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<McpResult>; close(): Promise<boolean>; diagnostics(): string };
