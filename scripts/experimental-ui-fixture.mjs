import { randomUUID } from 'node:crypto';

/** Populated inspection states. No owner data, account access or model inference. */
export function experimentalUiFixture() {
  const now = new Date().toISOString(), recordId = randomUUID(), revisionId = randomUUID();
  const source = { recordId, revisionId, number: 1, baseRevisionId: null, changeSequence: 1, kind: 'source', current: true, origin: 'owner', recordedAt: now, validFrom: null, validUntil: null, content: { kind: 'source', text: 'Keep controls readable and preserve my place when I switch views.', origin: 'owner' }, links: [], needsReview: false, status: 'current' };
  const records = [source, { ...source, recordId: randomUUID(), revisionId: randomUUID(), kind: 'statement', origin: 'inference', content: { kind: 'statement', mode: 'preference', text: 'Use native Windows typography with stronger labels and stable icons.', uncertainty: 'asserted', scope: { mode: 'global', basis: 'explicit', description: '', entities: [] } }, links: [{ recordId, revisionId, role: 'derived_from' }] }];
  for (const text of ['Preserve original dates when notes move between devices.', 'Continue relevant work with its retained task context.', 'Show provider failures beside the affected message.', 'Keep background work separate from shared foreground input.', 'Keep evidence separate from later interpretations.', 'Apply appearance to navigation, focus and selected controls.', 'Report actual transfer progress when the total is known.', 'Keep a previous working version available during an update.', 'Make recovery actions readable before starting them.', 'Preserve unsaved text when changing settings.']) records.push({ ...source, recordId: randomUUID(), revisionId: randomUUID(), content: { ...source.content, text } });
  const total = { usd: .42, requests: 12, known: 8, pending: 1, unknown: 0, subscription: 3 };
  const checkpoint = { id: randomUUID(), pinned: false, checkpoint: { version: 1, id: randomUUID(), createdAt: now, runtimeVersion: '0.16.2', schema: 24, database: { hash: 'a'.repeat(64), bytes: 28_400_000 }, assets: [] } };
  const schedule = { id: randomUUID(), revision: 1, sourceCommandId: randomUUID(), model: 'codex/gpt-6.1-sol', kind: 'reminder', text: 'Review the experimental interface after trying it for a few days.', localTime: '2027-01-12T18:00:00', timeZone: 'Europe/Lisbon', status: 'active', nextDueAt: '2027-01-12T18:00:00Z', createdAt: now, updatedAt: now };
  const application = { application: 'reading-list', releaseId: randomUUID(), revision: 1, name: 'Reading list', purpose: 'Keep articles and the next thing to read in one place.', version: '1.0.0', state: { next: 'Designing clear settings', saved: 4 }, stateSchema: {}, actions: [], hasView: false };
  const imported = { id: randomUUID(), taskId: randomUUID(), path: 'notes.txt', namespace: 'personal-notes', bytes: 12_400, offset: 12_400, sources: 18, complete: true };
  const reviewTask = { id: randomUUID(), parentId: null, sourceCommandId: null, purpose: 'memory-review', model: 'fixture', revision: 1, intent: 'run', status: 'completed', generation: null, dependencies: [], waitReason: null, createdAt: now, updatedAt: now, goal: 'Review changed evidence about interface preferences.', continuation: { result: { summary: 'Connected the readability preference to later feedback about stable controls. Original notes remain available as evidence.' } } };
  const reviews = { enabled: true, sequence: 1, policy: { minimumIntervalSeconds: 300, idleSeconds: 30, revisitIntervalSeconds: 86400, maxTriggers: 5, maxModelCalls: 12 }, activity: { completedReviews: 3, failedReviews: 0, insights: 1, kinds: [{ kind: 'group', records: 2, ownerTasks: 1, reviewTasks: 3 }, { kind: 'relationship', records: 4, ownerTasks: 2, reviewTasks: 3 }] }, jobs: [{ cursor: 1, id: randomUUID(), taskId: reviewTask.id, triggerSequence: 1, seeds: [{ recordId, revisionId, sequence: 1, reason: 'feedback', text: source.content.text }], createdAt: now, task: reviewTask, budget: { used: 4, limit: 12 } }], nextCursor: null };
  const answer = (res, data) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); return true; };
  return { records, handle(req, res, url) {
    if (req.method !== 'GET') return false;
    if (url.pathname === '/v1/knowledge/input') return answer(res, { source, interpretations: [records[1]], references: [], handling: 'handled' });
    if (url.pathname === '/v1/knowledge') return answer(res, { records: records.filter(item => (!url.searchParams.get('kind') || item.kind === url.searchParams.get('kind')) && item.content.text.toLowerCase().includes((url.searchParams.get('query') ?? '').toLowerCase())).map(item => ({ ...item, label: item.content.text })), nextCursor: null });
    if (url.pathname === '/v1/knowledge/record') return answer(res, records.find(item => item.recordId === url.searchParams.get('id')) ?? source);
    if (url.pathname === '/v1/knowledge/history-page') return answer(res, { revisions: [source], nextCursor: null });
    if (url.pathname === '/v1/knowledge/processing') return answer(res, { revisionId, input: { status: 'handled' }, reviews: [], usage: { ownerTasks: 2, reviewTasks: 1, recent: [] }, search: { lexical: true, generation: null, projected: false, segments: 1, indexed: 0, errors: [] } });
    if (url.pathname === '/v1/knowledge/neighborhood') return answer(res, { focus: source, nodes: [], edges: [], nextCursor: null });
    if (url.pathname === '/v1/knowledge/imports') return answer(res, { imports: [imported], nextCursor: null });
    if (url.pathname === '/v1/knowledge/reviews') return answer(res, reviews);
    if (url.pathname === '/v1/tasks/context') return answer(res, null);
    if (url.pathname === '/v1/models/costs') return answer(res, { observedAt: now, since: now, dayStart: now, today: total, total, models: [{ model: 'codex/gpt-6.1-sol', kind: 'chat', total: { ...total, usd: 0, requests: 3, known: 0, pending: 0, subscription: 3 } }, { model: 'openrouter/qwen/qwen3.5-27b', kind: 'chat', total: { ...total, requests: 9, subscription: 0 } }], recent: [] });
    if (url.pathname === '/v1/toolkit') return answer(res, [application]);
    if (url.pathname === '/v1/schedules') return answer(res, { items: [schedule], nextCursor: null, reminders: [], nextReminderCursor: null });
    if (url.pathname === '/v1/schedules/reminders') return answer(res, { items: [], nextCursor: null });
    if (url.pathname === '/v1/schedules/deliveries') return answer(res, { items: [], cursor: 0 });
    if (url.pathname === '/v1/checkpoints') return answer(res, [checkpoint]);
    return false;
  } };
}
