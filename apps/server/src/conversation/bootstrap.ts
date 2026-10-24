import { adaptiveRecall, usesLocalConversationContext } from '../knowledge/recall.ts';
import memoryRecall from '../../../../resources/prompts/memory-recall.md';
import writing from '../../../../resources/prompts/writing.md';
import instructions from '../../../../resources/prompts/conversation.md';
import identity from '../../../../resources/prompts/identity.md';
import { isCodexModel } from '../../../../packages/protocol/src/models.ts';
import { randomUUID } from 'node:crypto';
import { attachmentContext } from './attachments.ts';
import { interpretationTools } from './tools.ts';
import type { ChatMessage } from '../models/request.ts';
import type { Persistence } from '../persistence.ts';
import type { ModelService } from '../models/service.ts';
import type { SemanticIndex } from '../knowledge/indexer.ts';
import type { SharedScreen } from '../work/shared-screen.ts';
import type { InterpretationJob } from './store.ts';

type Services = { persistence: Persistence; models: Pick<ModelService, 'state'>;
  retrieval?: Pick<SemanticIndex, 'query'>; sharedScreen?: Pick<SharedScreen, 'state' | 'observe'> };

/** Assemble retained context separately from interpretation scheduling and commits. */
export async function conversationBootstrap({ persistence, models, retrieval, sharedScreen: screen }: Services,
  job: InterpretationJob, signal: AbortSignal): Promise<NonNullable<InterpretationJob['request']>> {
  const history = await persistence.interpretation('bootstrapHistory', job.commandId);
  const followUps = await persistence.interpretation('history', job.commandId, '', undefined, 'after');
  const tasks = await persistence.work('conversationTasks',job.targetId,job.receivedAt);
  const holds = await persistence.interpretation('holds');
  const memoryInsights = await persistence.insights('recent');
  const source = await persistence.knowledge('input', job.commandId);
  const knowledge = await adaptiveRecall(persistence, retrieval).prepare({ question: job.content, scope: { commandId: job.commandId, ...(job.targetId ? { taskId: job.targetId } : {}) },
    localContext: usesLocalConversationContext(job.content, Boolean(history.items.length)) }, signal);
  const model = models.state().configuration.selected;
  const continuation = isCodexModel(model) ? await persistence.interpretation('committedContinuation', job.commandId, model) : [];
  const sharedScreen = screen?.state() ?? null;
  let sharedScreenFrame: Record<string, unknown> | null = null;
  const visual: ChatMessage[] = [];
  const attachments = await attachmentContext(source?.source.content.kind === 'source' ? source.source.content.attachments ?? [] : [],
    Boolean(models.state().catalog.find(item => item.id === model && !item.error)?.modalities.includes('image')));
  visual.push(...attachments.messages);
  if (sharedScreen) {
    const metadata = models.state().catalog.find(item => item.id === model);
    if (!metadata?.modalities.includes('image') || metadata.error) sharedScreenFrame = { status: 'unsupported', reason: 'The selected model has no available image input.' };
    else try {
        const observed = await screen!.observe(signal, true);
      if (observed.share.id !== sharedScreen.id) throw new Error('The shared source changed before capture.');
      const { frame } = observed;
      sharedScreenFrame = { status: 'attached', presentedAt: frame.presentedAt, width: frame.width, height: frame.height };
      const frames = [...(frame.history ?? []), frame];
      sharedScreenFrame.frames = frames.map((image, index) => ({ presentedAt: image.presentedAt, latest: index === frames.length - 1 }));
      visual.push(...frames.map((image, index) => ({ role: 'user' as const, content: [
        { type: 'text' as const, text: JSON.stringify({ screenFrame: index + 1, presentedAt: image.presentedAt, latest: index === frames.length - 1 }) },
        { type: 'image_url' as const, image_url: { url: `data:image/jpeg;base64,${image.jpeg}`, detail: 'high' as const } },
      ] })));
    } catch (error) {
      signal.throwIfAborted();
      sharedScreenFrame = { status: 'unavailable', reason: error instanceof Error ? error.message : 'A fresh screen frame was unavailable.' };
    }
  }
  return { id: randomUUID(), model, sessionId: 'conversation-main', toolChoice: 'required',
    messages: [{ role: 'system', content: `${instructions}\n${identity}\n${memoryRecall}\n${writing}` }, { role: 'user', content: JSON.stringify({ currentSource: { commandId: job.commandId, content: job.content, utf16Length: job.content.length, receivedAt: job.receivedAt, targetId: job.targetId, recordId: source?.source.recordId, revisionId: source?.source.revisionId, attachments: attachments.files }, clock: { now: new Date().toISOString(), timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }, sharedScreen, sharedScreenFrame, memoryInsights, tasks, holds, history, followUps, knowledge }) }, ...continuation, ...visual], tools: interpretationTools };
}
