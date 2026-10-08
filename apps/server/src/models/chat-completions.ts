import { ModelError } from './json.ts';
import type { ChatMessage, ToolSchema } from './request.ts';
import { readChatCompletions } from './chat-completions-stream.ts';
import type { ModelStreamEvent } from './stream.ts';
import { compileToolValidators } from './tool-proposals.ts';
import { modelResponse } from './connection.ts';

type ChatCompletionsRequest = { model: string; messages: ChatMessage[]; tools?: ToolSchema[]; toolChoice?: 'required' };
type ChatCompletionsOptions = {
  url: string;
  headers: Record<string, string>;
  parameters: Record<string, unknown>;
  connectionMessage: string;
  disconnectedMessage: string;
  responseError: (status: number, retryAfter: string | null, response: Response) => ModelError | Promise<ModelError>;
  streamError?: (error: unknown) => ModelError | undefined;
  reasoningContent?: boolean;
  providerTools?: (tools: ToolSchema[]) => ToolSchema[];
  sendToolChoice?: boolean;
};

/** Direct inference produces proposals. Ada admits and executes them separately. */
export async function* chatCompletions(transport: typeof fetch, request: ChatCompletionsRequest, signal: AbortSignal, options: ChatCompletionsOptions): AsyncGenerator<ModelStreamEvent> {
  if (request.messages.some(message => message.native)) throw new ModelError('continuation_mismatch', 'Rebuild context before changing model connectors.');
  const validators = compileToolValidators(request.tools ?? []);
  const messages = options.reasoningContent ? request.messages.map(message => {
    if (message.role !== 'assistant' || message.reasoning === undefined) return message;
    const { reasoning, ...continuation } = message;
    return { ...continuation, reasoning_content: reasoning };
  }) : request.messages;
  const response = await modelResponse(transport, options.url, {
    method: 'POST', headers: options.headers,
    body: JSON.stringify({ model: request.model, messages, ...options.parameters,
      ...(request.tools?.length ? { tools: options.providerTools?.(request.tools) ?? request.tools } : {}),
      ...(request.toolChoice && options.sendToolChoice !== false ? { tool_choice: request.toolChoice } : {}),
      stream: true, stream_options: { include_usage: true } }),
    signal, redirect: 'error',
  }, signal).catch(error => {
    if (signal.aborted) throw error;
    if (error instanceof ModelError) throw error;
    throw new ModelError('connection_lost', options.connectionMessage, true);
  });
  if (!response.ok) {
    try { throw await options.responseError(response.status, response.headers.get('retry-after'), response); }
    finally { await response.body?.cancel().catch(() => undefined); }
  }
  if (!response.body || !response.headers.get('content-type')?.includes('text/event-stream')) {
    await response.body?.cancel();
    throw new ModelError('invalid_stream', 'The provider did not return an event stream.');
  }
  yield* readChatCompletions(response.body, signal, { validators, reasoningContent: options.reasoningContent, disconnectedMessage: options.disconnectedMessage, streamError: options.streamError });
}
