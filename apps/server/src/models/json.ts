export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new ModelError('invalid_data', 'Invalid model data.');
  return value as Record<string, unknown>;
}
export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}
export function number(value: unknown): number | null {
  if (typeof value === 'string' && !/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value)) return null;
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}
export class ModelError extends Error {
  constructor(readonly code: string, message: string, readonly retryable = false, readonly retryAfterMs?: number) { super(message); }
}
export class ToolProposalError extends ModelError {
  rejectedContinuation?: Record<string, unknown>;
  constructor(readonly toolFailure: import('../../../../packages/protocol/src/models.ts').ToolFailure) {
    super('invalid_tool', 'The proposed tool did not match its schema. No tools were executed.');
  }
}
