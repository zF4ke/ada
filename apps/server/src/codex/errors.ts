import { ModelError } from '../models/json.ts';

/** Provider messages can contain credentials. Only classified codes cross this boundary. */
export function codexErrorCode(error: Record<string, unknown> | null): string | null {
  if (!error) return null;
  const codes = ['contextWindowExceeded', 'sessionBudgetExceeded', 'usageLimitExceeded', 'rateLimitExceeded', 'serverOverloaded', 'internalServerError', 'unauthorized', 'badRequest', 'sandboxError'];
  if (typeof error.codexErrorInfo === 'string' && codes.includes(error.codexErrorInfo)) return error.codexErrorInfo;
  const message = typeof error.message === 'string' ? error.message : '';
  if (/unexpected status 401\b/i.test(message)) return 'unauthorized';
  if (/unexpected status 429\b/i.test(message)) return 'rateLimitExceeded';
  if (/unexpected status 50[0234]\b/i.test(message)) return 'serverOverloaded';
  const details = error.codexErrorInfo;
  if (details && typeof details === 'object') for (const kind of ['httpConnectionFailed', 'responseStreamConnectionFailed', 'responseStreamDisconnected']) {
    if (kind in details) {
      const value = (details as Record<string, { httpStatusCode?: number }>)[kind];
      return value?.httpStatusCode === 401 ? 'unauthorized' : value?.httpStatusCode === 429 ? 'rateLimitExceeded' : kind;
    }
  }
  return 'other';
}
export function codexTurnError(code: string | null) {
  const messages: Record<string, string> = {
    unauthorized: 'Codex authentication was rejected. Sign in to Codex again, then retry.',
    usageLimitExceeded: 'Your Codex allowance is exhausted. Retry when it resets.',
    sessionBudgetExceeded: 'Codex reached its session allowance. Retry after reviewing your account.',
    rateLimitExceeded: 'Codex is rate limited. Retry shortly.',
    serverOverloaded: 'Codex is temporarily unavailable. Retry shortly.',
    internalServerError: 'Codex could not complete this request. Retry shortly.',
    contextWindowExceeded: 'This request exceeds the Codex context window.',
    httpConnectionFailed: 'Could not connect to Codex. Check your connection and retry.',
    responseStreamConnectionFailed: 'Could not start the Codex response. Retry shortly.',
    responseStreamDisconnected: 'The Codex connection ended before the response completed. Retry.',
  };
  return new ModelError(code === 'contextWindowExceeded' ? 'input_limit' : `codex_${code ?? 'interrupted'}`, messages[code ?? ''] ?? 'Codex could not complete this request. No proposed action was executed.',
    ['usageLimitExceeded', 'rateLimitExceeded', 'serverOverloaded', 'internalServerError', 'httpConnectionFailed', 'responseStreamConnectionFailed', 'responseStreamDisconnected'].includes(code ?? ''), code === 'usageLimitExceeded' ? 60_000 : undefined);
}
