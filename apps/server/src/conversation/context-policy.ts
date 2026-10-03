import type { parseModelRequest } from '../models/request.ts';
import { boundConversationContext } from './context.ts';
import { boundedInterpreterToolResult } from './tool-result.ts';
import { bootstrapKnowledgeBytes, nextOptionalContextFraction } from '../models/context-budget.ts';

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
  if (window && request.model === 'local/model' && context?.value.knowledge) {
    context.value.knowledge = boundedInterpreterToolResult('search_knowledge', context.value.knowledge, bootstrapKnowledgeBytes(window));
    request = { ...request, messages: request.messages.map((message, index) => index === context.index ? { ...message, content: JSON.stringify(context.value) } : message) };
  }
  return boundConversationContext(request, window, output, { optionalFraction: fraction });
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
