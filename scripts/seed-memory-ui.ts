import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { ConversationStore } from '../apps/server/src/store.ts';

const directory = resolve(process.argv[2] ?? '');
if (dirname(directory) !== resolve(tmpdir()) || !basename(directory).startsWith('Ada memory ui ')) throw new Error('Use the isolated memory UI test directory.');
const store = new ConversationStore(join(directory, 'ada.sqlite'));
try {
  const source = store.knowledge.capture({ id: randomUUID(), causeId: randomUUID(), source: { kind: 'source', origin: 'owner', text: 'Reading practice preserves original wording and nearby exceptions.' } });
  const members = store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: Array.from({ length: 18 }, (_, number) => ({
    recordId: randomUUID(), revisionId: randomUUID(), baseRevisionId: null, content: { kind: 'statement' as const, mode: 'inference' as const,
      text: `Reading practice ${number + 1}. Preserve exact quotations in the document's context.`, uncertainty: 'tentative' as const,
      scope: { mode: 'unknown' as const, basis: 'inferred' as const, description: 'Candidate document-review practice.', entities: [] } },
    links: [{ role: 'derived_from' as const, recordId: source.recordId, revisionId: source.revisionId }] })) });
  const taskId = randomUUID(); store.work.apply({ kind: 'start', commandId: randomUUID(), taskId, model: 'fixture', goal: 'Inspect a synthetic document and preserve its exception.' });
  store.work.advance(store.work.claim()!, 'failed', { blocked: true }, 'The synthetic trial omitted an exception.');
  const experience = store.experience.capture(store.work.task(taskId)!)!;
  const groupId = randomUUID(), revisionId = randomUUID();
  const group = { recordId: groupId, revisionId, baseRevisionId: null, content: { kind: 'group' as const, name: 'Document review', purpose: 'Candidate ability for reading and checking claims.', abilityEvidence: 'observed' as const },
    links: [{ role: 'derived_from' as const, recordId: source.recordId, revisionId: source.revisionId }, { role: 'supports' as const, recordId: experience.recordId, revisionId: experience.revisionId },
      ...members.map(member => ({ role: 'member' as const, recordId: member.recordId }))] };
  store.knowledge.commit({ id: randomUUID(), causeId: randomUUID(), changes: [group, { ...group, recordId: randomUUID(), revisionId: randomUUID(),
    content: { ...group.content, name: 'Fact checking', purpose: 'An overlapping candidate ability sharing review practices.' } }] });
  store.search.synchronize(); console.log(JSON.stringify({ groupId, revisionId, records: 23 }));
} finally { store.close(); }
