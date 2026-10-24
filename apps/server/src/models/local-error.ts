import { ModelError } from './json.ts';

const contextCodes = new Set(['context_length_exceeded', 'context_window_exceeded', 'input_too_long', 'input_token_limit_exceeded', 'exceed_context_size_error']);
const templateCodes = new Set(['chat_template_error', 'template_error', 'jinja_exception', 'jinja_error']);
const templateMessages = [
  /\bJinja\s+(?:Exception|error)\b/i,
  /\bsystem messages? must (?:be|appear) at (?:the )?(?:beginning|start)\b/i,
  /\bconversation roles must alternate\b/i,
];
const contextMessages = [
  /(?:input|prompt|requested)\s+(?:length|tokens?|token count).{0,100}(?:exceed|greater than|too (?:large|long)).{0,100}(?:context|limit|maximum)/i,
  /(?:context (?:length|window)|maximum context length).{0,100}(?:exceeded|too small|only|tokens).{0,100}(?:input|prompt|requested|provided)/i,
  /trying to keep the first \d+ tokens when context overflows.{0,200}context length/i,
  /cannot truncate prompt.{0,100}n_keep.{0,100}n_ctx/i,
  /request\s*\(\d+\s+tokens\)\s+exceeds\s+(?:the\s+)?available context size\s*\(\d+\s+tokens\)/i,
];
type ErrorDetail = { code?: string; type?: string; message?: string; toolSchema?: boolean };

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

function decodeErrorDetail(raw: unknown, depth = 0): ErrorDetail {
  const detail = raw && typeof raw === 'object' && 'error' in raw ? raw.error : raw;
  if (typeof detail === 'string') {
    if (detail.length > 16_384) return {};
    const serialized = /^Engine protocol predict request returned\s*400\b/i.test(detail) ? detail.slice(detail.indexOf('{')) : detail;
    if (depth < 2 && serialized.trimStart().startsWith('{')) {
      try { return decodeErrorDetail(JSON.parse(serialized), depth + 1); } catch { /* Classify only known message wording below. */ }
    }
    return { message: detail, toolSchema: rejectedToolSchema(detail) };
  }
  if (!detail || typeof detail !== 'object') return {};
  const bounded = (value: unknown) => typeof value === 'string' && value.length <= 16_384 ? value : undefined;
  return { code: 'code' in detail ? bounded(detail.code) : undefined, type: 'type' in detail ? bounded(detail.type) : undefined,
    message: 'message' in detail ? bounded(detail.message) : undefined,
    toolSchema: rejectedToolSchema('issues' in detail ? detail.issues : detail) };
}

export function localStreamError(error: unknown): ModelError | undefined {
  const detail = decodeErrorDetail(error);
  const nested = decodeErrorDetail(detail.message);
  if ([detail, nested].some(value => contextCodes.has(value.code ?? '') || contextCodes.has(value.type ?? '') || contextMessages.some(pattern => pattern.test(value.message ?? '')))) {
    return new ModelError('input_limit', 'The local model input exceeds its loaded context window. Load the model with a larger context or rebuild a smaller task context.');
  }
  if (detail.toolSchema) return new ModelError('local_tool_schema', 'The local runtime rejected a tool schema. Check its schema compatibility or update the local runtime.');
  if ([detail, nested].some(value => templateCodes.has(value.code ?? '') || templateCodes.has(value.type ?? '') || templateMessages.some(pattern => pattern.test(value.message ?? '')))) {
    return new ModelError('local_request_format', 'The local model rejected the conversation format. Check its chat template and rebuild the request with compatible message ordering.');
  }
}

async function errorDetail(response: Response): Promise<unknown> {
  if (!response.body) return {};
  const reader = response.body.getReader();
  const timeout = setTimeout(() => { void reader.cancel().catch(() => undefined); }, 2000);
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
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch { return {}; }
  finally { clearTimeout(timeout); await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

export async function localResponseError(status: number, _retryAfter: string | null, response: Response): Promise<ModelError> {
  if (status === 400 || status === 413 || status === 422) {
    const classified = localStreamError(await errorDetail(response));
    if (classified) return classified;
  }
  return new ModelError(status === 401 || status === 403 ? 'authentication' : 'provider_error',
    `The local model server returned HTTP ${status}. Check its loaded model and server settings.`, status >= 500 || status === 429);
}
