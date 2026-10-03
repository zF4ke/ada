import { ModelError } from './json.ts';

const contextCodes = new Set(['context_length_exceeded', 'context_window_exceeded', 'input_too_long', 'input_token_limit_exceeded']);
const contextMessages = [
  /(?:input|prompt|requested)\s+(?:length|tokens?|token count).{0,100}(?:exceed|greater than|too (?:large|long)).{0,100}(?:context|limit|maximum)/i,
  /(?:context (?:length|window)|maximum context length).{0,100}(?:exceeded|too small|only|tokens).{0,100}(?:input|prompt|requested|provided)/i,
  /trying to keep the first \d+ tokens when context overflows.{0,200}context length/i,
  /cannot truncate prompt.{0,100}n_keep.{0,100}n_ctx/i,
];

function rejectedToolSchema(detail: unknown): boolean {
  let issues = detail;
  if (typeof issues === 'string') {
    try { issues = JSON.parse(issues); } catch { return false; }
  }
  if (!Array.isArray(issues)) return false;
  return issues.some(issue => issue && typeof issue === 'object' && issue.code === 'invalid_type' &&
    Array.isArray(issue.path) && Number.isSafeInteger(issue.path[0]) && issue.path[0] >= 0 &&
    issue.path[1] === 'function' && issue.path[2] === 'parameters');
}

async function errorDetail(response: Response): Promise<{ code?: string; message?: string; toolSchema?: boolean }> {
  if (!response.body) return {};
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 16_384) return {};
      chunks.push(chunk.value);
    }
    const raw = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const detail = raw?.error ?? raw;
    if (typeof detail === 'string') return { message: detail, toolSchema: rejectedToolSchema(detail) };
    return { code: typeof detail?.code === 'string' ? detail.code : undefined, message: typeof detail?.message === 'string' ? detail.message : undefined,
      toolSchema: rejectedToolSchema(detail?.issues ?? detail) };
  } catch { return {}; }
  finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

export async function localResponseError(status: number, _retryAfter: string | null, response: Response): Promise<ModelError> {
  if (status === 400 || status === 413 || status === 422) {
    const detail = await errorDetail(response);
    if (contextCodes.has(detail.code ?? '') || contextMessages.some(pattern => pattern.test(detail.message ?? ''))) {
      return new ModelError('input_limit', 'The local model input exceeds its loaded context window. Load the model with a larger context or rebuild a smaller task context.');
    }
    if (detail.toolSchema) return new ModelError('local_tool_schema', 'The local runtime rejected a tool schema. Check its schema compatibility or update the local runtime.');
  }
  return new ModelError(status === 401 || status === 403 ? 'authentication' : 'provider_error',
    `The local model server returned HTTP ${status}. Check its loaded model and server settings.`, status >= 500 || status === 429);
}
