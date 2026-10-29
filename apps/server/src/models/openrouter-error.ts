import { ModelError, object } from './json.ts';

const maximumErrorBytes = 16 * 1024;
const maximumErrorReadMilliseconds = 2000;

function categoryFromError(raw: unknown): string {
  const error = object(raw), metadata = object(error.metadata ?? {});
  if (metadata.error_type === 'provider_unavailable' || metadata.error_type === 'provider_overloaded') return 'temporary_availability';
  if (metadata.error_type === 'not_found') return 'missing_resource';
  const text = [error.message, metadata.raw].filter(value => typeof value === 'string').join('\n');
  if (Buffer.byteLength(text) > maximumErrorBytes) return '';
  if (/context.{0,30}(length|window|limit)|maximum.{0,20}(token|context)|too many tokens/i.test(text)) return 'input_limit';
  if (/data policy|privacy settings/i.test(text)) return 'data_policy';
  if (/free-models-per-day|free.{0,20}model.{0,40}(per day|daily)/i.test(text)) return 'free_daily_limit';
  if (/tool_choice|support.{0,30}tool use/i.test(text)) return 'capability_unavailable';
  if (/JSON Schema.{0,40}(keyword|support)|keyword.{0,40}not supported/i.test(text)) return 'tool_schema';
  return '';
}

/** Inspect bounded error text for known categories; never expose provider text or echoed inputs. */
async function errorCategory(response: Response): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const timeout = setTimeout(() => { void reader.cancel().catch(() => undefined); }, maximumErrorReadMilliseconds);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumErrorBytes) return '';
      chunks.push(value);
    }
    const bytes = Buffer.concat(chunks);
    return categoryFromError(object(JSON.parse(bytes.toString('utf8'))).error);
  } catch { return ''; }
  finally { clearTimeout(timeout); await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

export async function openRouterError(response: Response): Promise<ModelError> {
  const { status } = response;
  const retryAfter = response.headers.get('retry-after');
  const seconds = retryAfter && /^\d+$/.test(retryAfter) ? Number(retryAfter) : null;
  const date = retryAfter ? Date.parse(retryAfter) : NaN;
  const delay = seconds !== null ? seconds * 1000 : Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
  const inspected = [400, 404, 413, 422, 429].includes(status);
  const category = inspected ? await errorCategory(response) : '';
  if (!category && !inspected) await response.body?.cancel().catch(() => undefined);
  return classifiedError(status, category, delay);
}

function classifiedError(status: number, category: string, delay?: number, streamed = false): ModelError {
  if (category === 'temporary_availability') return new ModelError('route_unavailable', 'The provider is temporarily unavailable. Ada will retry automatically.', true,
    delay !== undefined && Number.isSafeInteger(delay) ? delay : undefined);
  // OpenRouter refuses free models until the account allows them, and caps free requests per day.
  if (category === 'data_policy') return new ModelError('route_unavailable', 'OpenRouter\'s privacy settings block this free model. Allow free model providers at openrouter.ai/settings/privacy, then try again.');
  if (category === 'free_daily_limit') return new ModelError('rate_limited', 'You reached OpenRouter\'s daily limit for free models. It resets tomorrow. Adding 10 USD of OpenRouter credits raises it to 1,000 requests a day.');
  if ([400, 404, 413, 422].includes(status)) {
    if (category === 'input_limit' || status === 413) return new ModelError('input_limit', 'The provider cannot fit this request in its context window. Ada will rebuild a smaller context.');
    if (category === 'capability_unavailable') return new ModelError('capability_unavailable', 'The selected provider does not support this tool-call request. Choose another provider for this model.');
    if (category === 'tool_schema') return new ModelError('capability_unavailable', 'The selected provider rejected Ada\'s tool schema. Choose another provider for this model.');
    if (status === 404) return new ModelError('route_unavailable', 'OpenRouter has no available endpoint for this configured route. Refresh providers or choose another provider.');
  }
  const code = status === 401 || status === 403 ? 'authentication' : status === 402 ? 'credit_exhausted' : status === 429 ? 'rate_limited' : 'provider_error';
  return new ModelError(code, code === 'authentication' ? 'Check your OpenRouter API key.' : code === 'credit_exhausted' ? 'OpenRouter credits are unavailable.' : code === 'rate_limited' ? 'This route is rate limited. Ada will retry automatically.' : streamed ? `The provider interrupted this response (${status}).` : `The model provider returned HTTP ${status}.`, status >= 500 || status === 429,
    delay !== undefined && Number.isSafeInteger(delay) ? delay : undefined);
}

export function openRouterStreamError(raw: unknown): ModelError | undefined {
  try {
    const error = object(raw), status = error.code;
    if (typeof status !== 'number' || !Number.isInteger(status) || status < 400 || status > 599) return undefined;
    return classifiedError(status, categoryFromError(error), undefined, true);
  } catch { return undefined; }
}
