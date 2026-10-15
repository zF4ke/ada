export const javascriptPolicy = {
  codeCharacters: 128_000, outputBytes: 32_000, resultCharacters: 16_000, imagesPerCell: 4,
  imageBytes: 8_000_000, defaultYieldMs: 1_000, maximumYieldMs: 30_000,
  defaultTimeoutMs: 30_000, maximumTimeoutMs: 120_000, maximumCells: 256,
  maximumSessions: 8, sessionProtocolBytes: 16_000_000,
} as const;

export type JavaScriptItem = { kind: 'stdout' | 'stderr' | 'text'; text: string }
  | { kind: 'result'; text: string; format: 'json' | 'inspect'; truncated: boolean }
  | { kind: 'image'; path: string; hash: string; bytes: number; mediaType: string };
export type JavaScriptError = { name: string; message: string; stack?: string };
export type WorkerRequest = { cellId: string; code: string };
export type WorkerEvent = { token: string } & (
  { kind: 'ready' }
  | { kind: 'item'; cellId: string | null; item: JavaScriptItem }
  | { kind: 'done'; cellId: string; state: 'completed' | 'failed'; error?: JavaScriptError; omittedBytes: number; backgroundOmittedBytes: number }
);
export type JavaScriptResult = {
  session: { id: string; state: 'running' | 'closed'; variablesRetained: boolean };
  cell: { id: string; state: 'running' | 'completed' | 'failed' | 'cancelled'; error?: JavaScriptError; omittedBytes: number } | null;
  items: JavaScriptItem[]; background: JavaScriptItem[]; backgroundOmittedBytes: number; released: boolean; effectMayHaveOccurred: boolean;
  resetReason?: string; goalVerified: false;
};
