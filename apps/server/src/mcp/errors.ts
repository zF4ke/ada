/** A failure retains protocol classification without exposing credential-bearing messages. */
export class McpFailure extends Error {
  constructor(message: string, readonly code?: string | number, readonly released = true) { super(message); }
}
export function mcpFailure(error: unknown, redact: (message: string) => string, released = true) {
  const code = error && typeof error === 'object' && 'code' in error && ['number', 'string'].includes(typeof error.code) ? error.code as string | number : undefined;
  return new McpFailure(redact(error instanceof Error ? error.message : 'MCP operation failed.'), code, released);
}
