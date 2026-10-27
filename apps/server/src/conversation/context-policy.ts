import { knowledgeForModel } from '../knowledge/presentation.ts';
import type { parseModelRequest } from '../models/request.ts';
import { imageContextPolicy } from '../models/input-size.ts';
import { boundConversationContext } from './context.ts';
import { boundedInterpreterToolResult, interpreterReadResult } from './tool-result.ts';
import { bootstrapKnowledgeBytes, nextOptionalContextFraction, conversationContextPolicy, interpreterToolResultBytes } from '../models/context-budget.ts';

type Request = ReturnType<typeof parseModelRequest>;
function bootstrap(request: Request) {
  const index = request.messages.findIndex(message => message.role === 'user' && typeof message.content === 'string');
  if (index < 0) return undefined;
  try {
    const value = JSON.parse(request.messages[index]!.content as string);
    return value?.currentSource ? { index, value } : undefined;
  } catch { return undefined; }
}

/** Persist a projection before inference, keeping the current source unchanged. */
export function fitInterpretationContext(request: Request, window: number | undefined, output: number): Request {
  const context = bootstrap(request);
  const fraction = context?.value.contextBudget?.optionalFraction ?? 1;
  if (context?.value.knowledge) {
    context.value.knowledge = boundedInterpreterToolResult('search_knowledge', knowledgeForModel(context.value.knowledge),
      window ? bootstrapKnowledgeBytes(window) : conversationContextPolicy.maximumBootstrapKnowledgeBytes);
    request = { ...request, messages: request.messages.map((message, index) => index === context.index ? { ...message, content: JSON.stringify(context.value) } : message) };
  }
  const calls = new Map(request.messages.flatMap(message => message.tool_calls?.map(call => [call.id, call.function.name] as const) ?? []));
  request = { ...request, messages: request.messages.map(message => {
    const name = message.tool_call_id && calls.get(message.tool_call_id);
    if (message.role !== 'tool' || !name || typeof message.content !== 'string') return message;
    try { return { ...message, content: JSON.stringify(interpreterReadResult(name, JSON.parse(message.content), interpreterToolResultBytes(window, 1)).value) }; }
    catch (error) { if (error instanceof SyntaxError) return message; throw error; }
  }) };
  return boundConversationContext(request, window, output, { optionalFraction: fraction,
    preferredInputTokens: conversationContextPolicy.preferredInputTokens + (Array.isArray(context?.value.sharedScreenFrame?.frames) ? context.value.sharedScreenFrame.frames.length * imageContextPolicy.estimatedTokensPerImage : 0) });
}

/** Context rejection permits two smaller inference requests, without replaying tools. */
export function shrinkInterpretationContext(request: Request, window: number | undefined, output: number): Request | undefined {
  const context = bootstrap(request);
  if (!context) return undefined;
  const fraction = context.value.contextBudget?.optionalFraction ?? 1;
  const nextFraction = nextOptionalContextFraction(fraction);
  if (nextFraction === undefined) return undefined;
  context.value.contextBudget = { ...context.value.contextBudget, optionalFraction: nextFraction };
  const messages = request.messages.map((message, index) => index === context.index ? { ...message, content: JSON.stringify(context.value) } : message);
  const fitted = fitInterpretationContext({ ...request, messages }, window, output);
  return Buffer.byteLength(JSON.stringify(fitted.messages)) < Buffer.byteLength(JSON.stringify(request.messages)) ? fitted : undefined;
}
