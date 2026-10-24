import { ModelError } from '../models/json.ts';
import type { ChatMessage, ToolSchema } from '../models/request.ts';
import { conversationContextPolicy, conversationInputBytes } from '../models/context-budget.ts';
import { modelContextBytes } from '../models/input-size.ts';

type Request = { messages: ChatMessage[]; tools?: ToolSchema[] };
type ObjectValue = Record<string, unknown>;
type Projection = { field: string; values: unknown[]; pinned: Set<number>; selected: Set<number>; resolver: string; apply(payload: ObjectValue, values: unknown[]): void };
const object = (value: unknown): ObjectValue | undefined => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as ObjectValue : undefined;
const bytes = modelContextBytes;

function reference(value: unknown): ObjectValue | undefined {
  const item = object(value), record = object(item?.record) ?? item;
  if (typeof record?.recordId === 'string') return { recordId: record.recordId, ...(typeof record.revisionId === 'string' ? { revisionId: record.revisionId } : {}) };
  if (typeof item?.commandId === 'string') return { commandId: item.commandId, ...(typeof item.sequence === 'number' ? { sequence: item.sequence } : {}) };
  if (typeof item?.id === 'string') return { id: item.id, ...(typeof item.revision === 'number' ? { revision: item.revision } : {}) };
  return undefined;
}

/** Keep source and tool authority exact; optional retained records have explicit omissions. */
export function boundConversationContext<T extends Request>(request: T, window: number | undefined, maxOutputTokens: number,
  options: { optionalFraction?: number; preferredInputTokens?: number } = {}): T {
  if ((!window || !Number.isFinite(window) || window <= 0) && !options.preferredInputTokens) return request;
  if (options.optionalFraction !== undefined && (typeof options.optionalFraction !== 'number' || !Number.isFinite(options.optionalFraction))) {
    throw new ModelError('invalid_configuration', 'The conversation context budget fraction must be a finite number.');
  }
  const fraction = Math.max(0, Math.min(1, options.optionalFraction ?? 1));
  const byteBudget = window ? conversationInputBytes(window, maxOutputTokens) : Number.POSITIVE_INFINITY;
  const preferredBytes = options.preferredInputTokens ? options.preferredInputTokens / conversationContextPolicy.estimatedTokensPerByte : byteBudget;
  if (fraction === 1 && bytes(request) <= Math.min(byteBudget, preferredBytes)) return request;
  const index = request.messages.findIndex(message => {
    if (message.role !== 'user' || typeof message.content !== 'string') return false;
    try { return Boolean(object(JSON.parse(message.content))?.currentSource); } catch { return false; }
  });
  const fail = () => new ModelError('input_limit', 'The selected model context is too small for the exact current source, instructions, tools, images or latest tool result. Load a larger context, choose another model, or request a smaller tool result. No source or tool arguments were truncated.');
  if (index < 0) { if (bytes(request) > byteBudget) throw fail(); return request; }
  const source = JSON.parse(request.messages[index]!.content as string) as ObjectValue;
  const projectedFraction = object(source.contextBudget)?.projectedFraction;
  if (typeof projectedFraction === 'number' && Number.isFinite(projectedFraction) && projectedFraction >= 0 && projectedFraction <= fraction && bytes(request) <= Math.min(byteBudget, preferredBytes)) return request;
  const target = object(source.currentSource)?.targetId;
  const projections: Projection[] = [];
  const add = (field: string, values: unknown[], resolver: string, apply: Projection['apply'], pinned = new Set<number>()) => {
    projections.push({ field, values, resolver, apply, pinned, selected: new Set(pinned) });
  };
  const knowledge = object(source.knowledge);
  if (knowledge && ['guidance', 'candidates'].some(key => Array.isArray(knowledge[key]))) {
    for (const key of ['guidance', 'candidates']) if (Array.isArray(knowledge[key])) add(`knowledge.${key}`, knowledge[key] as unknown[], 'inspect_knowledge',
      (payload, values) => { payload.knowledge = { ...object(payload.knowledge), [key]: values }; }, new Set((knowledge[key] as unknown[]).flatMap((item, i) => key === 'guidance' || Array.isArray(object(item)?.requiredBy) && (object(item)!.requiredBy as unknown[]).length > 0 ? [i] : [])));
  } else if (source.knowledge !== undefined && source.knowledge !== null) add('knowledge', [source.knowledge], 'search_knowledge', (payload, values) => { payload.knowledge = values[0] ?? null; });
  for (const field of ['followUps', 'history']) {
    const page = object(source[field]);
    if (page && Array.isArray(page.items)) add(field, page.items, 'conversation_history', (payload, values) => {
      const last = object(values.at(-1)), omitted = values.length < (page.items as unknown[]).length;
      const first = object((page.items as unknown[])[0]);
      const before = page.direction !== 'after';
      const cursor = typeof last?.sequence === 'number' ? last.sequence : typeof first?.sequence === 'number' ? first.sequence + (before ? 1 : -1) : page.nextCursor;
      payload[field] = { ...page, items: values, ...(omitted ? { nextCursor: cursor, contextLimited: true } : {}) };
    });
  }
  for (const field of ['holds', 'tasks', 'memoryInsights']) {
    const value = source[field], page = object(value);
    if (Array.isArray(value)) {
      const pinned = new Set(value.flatMap((item, i) => target && (object(item)?.id === target || object(item)?.taskId === target) ? [i] : []));
      add(field, value, field === 'tasks' ? 'inspect_task_progress' : field === 'holds' ? 'conversation_history' : 'search_knowledge', (payload, values) => { payload[field] = values; }, pinned);
    } else if (page && Array.isArray(page.items)) add(field, page.items, 'search_knowledge', (payload, values) => { payload[field] = { ...page, items: values, contextLimited: values.length < (page.items as unknown[]).length }; });
    else if (value !== undefined && value !== null) add(field, [value], 'search_knowledge', (payload, values) => { payload[field] = values[0] ?? null; });
  }

  // An earlier retrieval turn can disappear only with all of its matching results.
  // Images, corrections, incomplete turns and the latest complete turn stay exact.
  const groups: { indices: number[]; calls: NonNullable<ChatMessage['tool_calls']> }[] = [];
  for (let i = index + 1; i < request.messages.length; i++) {
    const message = request.messages[i]!;
    if (message.role !== 'assistant' || !message.tool_calls?.length || message.native || hasImage(message)) continue;
    const identities = new Set(message.tool_calls.map(call => call.id));
    if (identities.size !== message.tool_calls.length) continue;
    const indices = [i];
    let cursor = i + 1;
    while (request.messages[cursor]?.role === 'tool') {
      const result = request.messages[cursor]!;
      if (!result.tool_call_id || !identities.delete(result.tool_call_id) || hasImage(result)) break;
      indices.push(cursor++);
    }
    if (identities.size === 0 && request.messages[cursor]?.role !== 'tool') { groups.push({ indices, calls: message.tool_calls }); i = cursor - 1; }
  }
  const optionalGroups = groups.slice(0, -1), keptGroups = new Set<number>();
  const screen = object(source.sharedScreenFrame), declaredFrames = Array.isArray(screen?.frames) ? screen.frames : [];
  const historicalImages = request.messages.flatMap((message, index) => {
    if (message.role !== 'user' || !Array.isArray(message.content) || message.content.length !== 2 || message.content[0]?.type !== 'text' || message.content[1]?.type !== 'image_url') return [];
    try {
      const meta = object(JSON.parse(message.content[0].text));
      return meta?.latest === false && declaredFrames.some(value => object(value)?.presentedAt === meta.presentedAt && object(value)?.latest === false) ? [{ index, at: meta.presentedAt }] : [];
    } catch { return []; }
  });
  const keptImages = new Set<number>();

  const omittedIndices = () => new Set(optionalGroups.flatMap((group, i) => keptGroups.has(i) ? [] : group.indices));
  function render(): T {
    const payload: ObjectValue = { ...source, contextBudget: { ...object(source.contextBudget), projectedFraction: fraction } };
    const omissions: ObjectValue[] = Array.isArray(source.contextOmissions) ? [...source.contextOmissions] : [];
    for (const projection of projections) {
      const kept = projection.values.filter((_, i) => projection.selected.has(i));
      projection.apply(payload, kept);
      const omitted = projection.values.filter((_, i) => !projection.selected.has(i));
      if (omitted.length) omissions.push({ field: projection.field, count: omitted.length, resolver: projection.resolver,
        references: omitted.slice(0, conversationContextPolicy.maximumOmissionReferences).map(reference).filter(Boolean), ...(projection.field === 'history' || projection.field === 'followUps' ? { direction: object(source[projection.field])?.direction, nextCursor: object(payload[projection.field])?.nextCursor } : {}),
        reason: 'Context budget. Original records remain retained; omitted records are not evidence of absence.' });
    }
    const excluded = omittedIndices();
    const omittedImages = historicalImages.filter(image => !keptImages.has(image.index));
    for (const image of omittedImages) excluded.add(image.index);
    if (omittedImages.length) {
      const omittedTimes = new Set(omittedImages.map(image => image.at));
      payload.sharedScreenFrame = { ...screen, frames: declaredFrames.filter(value => !omittedTimes.has(object(value)?.presentedAt)) };
      omissions.push({ field: 'screenHistory', count: omittedImages.length, presentedAt: [...omittedTimes], reason: 'Historical images omitted to fit this model context. The current screen is still attached. The original request retains these images.' });
    }
    if (optionalGroups.some((_, i) => !keptGroups.has(i))) omissions.push({ field: 'earlierToolTurns', count: optionalGroups.length - keptGroups.size,
      lookups: optionalGroups.filter((_, i) => !keptGroups.has(i)).flatMap(group => group.calls.map(call => ({ id: call.id, name: call.function.name, arguments: call.function.arguments }))),
      reason: 'Complete earlier retrieval turns omitted. Repeat a lookup if its result is still needed. Durable interpretation requests retain the originals.' });
    if (omissions.length) payload.contextOmissions = omissions;
    const messages = request.messages.flatMap((message, i) => excluded.has(i) ? [] : [i === index ? { ...message, content: JSON.stringify(payload) } : message]);
    return { ...request, messages };
  }
  let result = render();
  const mandatoryBytes = bytes(result);
  if (mandatoryBytes > byteBudget) throw fail();
  const limit = mandatoryBytes + Math.max(0, Math.min(byteBudget, preferredBytes) - mandatoryBytes) * fraction;
  // Prefer recent continuation evidence, then guidance, retrieval candidates and history.
  for (let i = optionalGroups.length - 1; i >= 0; i--) {
    keptGroups.add(i); const candidate = render();
    if (bytes(candidate) <= limit) result = candidate; else keptGroups.delete(i);
  }
  // Keep the active exchange ahead of optional retrieval without expanding a
  // short chat to the model's entire capacity.
  const history = projections.find(projection => projection.field === 'history');
  const historyMaximum = history ? Math.floor(history.values.length * fraction) : 0;
  const recentTurns = Math.min(historyMaximum, conversationContextPolicy.recentConversationTurns);
  if (history) for (let i = 0; i < recentTurns; i++) {
    history.selected.add(i); const candidate = render();
    if (bytes(candidate) <= limit) result = candidate;
    else { history.selected.delete(i); break; }
  }
  // Add a spread of older screens rather than only the most recent cluster.
  const ranges = historicalImages.length ? [[0, historicalImages.length - 1]] : [];
  const imageOrder: number[] = [];
  while (ranges.length) {
    const [start, end] = ranges.shift()!;
    const middle = Math.floor((start! + end!) / 2);
    imageOrder.push(middle);
    if (start! < middle) ranges.push([start!, middle - 1]);
    if (middle < end!) ranges.push([middle + 1, end!]);
  }
  for (const ordinal of imageOrder.slice(0, Math.ceil(imageOrder.length * fraction))) {
    const image = historicalImages[ordinal]!;
    keptImages.add(image.index); const candidate = render();
    if (bytes(candidate) <= limit) result = candidate; else keptImages.delete(image.index);
  }
  if (history) for (let i = recentTurns; i < historyMaximum; i++) {
    history.selected.add(i); const candidate = render();
    if (bytes(candidate) <= limit) result = candidate;
    else {
      // Roll over once, leaving space to append again. Sliding off one old turn
      // on every request would invalidate the cache prefix on every reply.
      for (const index of history.selected) if (index >= recentTurns) history.selected.delete(index);
      result = render(); break;
    }
  }
  for (const projection of projections) for (let i = 0; i < projection.values.length; i++) {
    if (projection === history) continue;
    if (projection.selected.has(i)) continue;
    projection.selected.add(i); const candidate = render();
    if (bytes(candidate) <= limit) result = candidate;
    else {
      projection.selected.delete(i);
      // Page cursors must continue after a contiguous retained prefix.
      if (projection.field === 'history' || projection.field === 'followUps') break;
    }
  }
  return result;
}

function hasImage(message: ChatMessage) {
  return Array.isArray(message.content) && message.content.some(part => part.type === 'image_url');
}
