/** Operational status and provider-supplied visible thinking, scoped to the active conversation. */
export type ConversationProgress = {
  commandId: string; attemptId?: string; model?: string; attemptNumber: number;
  phase: 'preparing' | 'waiting' | 'reasoning' | 'responding' | 'tool-proposal' | 'retrieving' | 'validating' | 'correcting' | 'retrying';
  startedAt: string; updatedAt: string; retryAt?: string; toolName?: string;
  inputTokens?: number; outputTokens?: number;
  thinking?: { text: string; kind: 'reasoning' | 'summary'; truncated?: boolean };
  failure?: { code: string; message: string };
  retryReason?: 'correction' | 'rate_limited' | 'connection' | 'missing_tool';
};
