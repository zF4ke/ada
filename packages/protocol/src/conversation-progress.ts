/** Operational status only. Model reasoning and private context never cross this interface. */
export type ConversationProgress = {
  commandId: string; attemptId?: string; model?: string; attemptNumber: number;
  phase: 'preparing' | 'waiting' | 'reasoning' | 'responding' | 'tool-proposal' | 'retrieving' | 'validating' | 'correcting' | 'retrying';
  startedAt: string; updatedAt: string; retryAt?: string; toolName?: string;
  inputTokens?: number; outputTokens?: number;
};
