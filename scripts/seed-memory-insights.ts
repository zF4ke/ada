import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ConversationStore } from '../apps/server/src/store.ts';
import { parseModelRequest } from '../apps/server/src/models/request.ts';
import { interpretationTools } from '../apps/server/src/conversation/interpreter.ts';

const directory = resolve(process.argv[2] ?? '');
if (dirname(directory) !== resolve(tmpdir()) || !basename(directory).startsWith('Ada insight ui ')) throw new Error('Use the isolated insight UI directory.');
const store = new ConversationStore(join(directory, 'ada.sqlite'));
try {
  const source = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'import', text: 'The audit requires approval. Routine drafts may use automatic styling.' } });
  const task = store.reviews.schedule('fixture')!, claim = store.work.claim()!;
  const offer = store.context.offer(task.id, claim.revision, { text: 'audit approval', directIds: [source.recordId] });
  const activation = store.context.accept(task.id, { offerId: offer.id,
    selections: [...offer.candidates.guidance, ...offer.candidates.candidates].map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId, purpose: 'Fixture evidence.' })),
    exclusions: [], reviews: offer.changes.map(change => ({ sequence: change.sequence, disposition: 'applicable', reason: 'Fixture triggering source.' })), gaps: [] });
  const { attempt } = store.work.admit(claim, { id: randomUUID(), effectKey: randomUUID(), adapter: 'report_memory_insight', resources: [], activationId: activation.id,
    request: { kind: 'question', text: 'Does explicit approval still apply to audit layouts? Routine drafts have a different rule.',
      evidence: [{ recordId: source.recordId, revisionId: source.revisionId }], triggerRecordIds: [source.recordId] } }, randomUUID());
  store.insights.report(claim, attempt.id);
  store.work.advance(claim, 'completed', { result: { summary: 'Reported the scoped audit question.' } }, null);
  if (process.argv.includes('--reminder')) {
    const commandId = randomUUID(), text = 'Remind me to check notification isolation.';
    store.accept({ version: 1, conversationId: 'main', commandId, content: text });
    const request = parseModelRequest({ id: randomUUID(), model: 'fixture', messages: [{ role: 'user', content: 'Fixture explicit reminder.' }], tools: interpretationTools });
    store.interpretation.prepare(commandId, request);
    store.interpretation.commit(commandId, request.id, [{ kind: 'schedule', spec: { kind: 'reminder', text: 'Check notification isolation.', localTime: '2026-01-01T10:00:00', timeZone: 'UTC' }, span: { start: 0, end: text.length, quote: text } }]);
    store.schedules.fire('2026-01-01T10:01:00Z');
  }
  console.log(JSON.stringify({ sourceId: source.recordId, taskId: task.id }));
} finally { store.close(); }
