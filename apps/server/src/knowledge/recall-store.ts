import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { CommandError } from '../../../../packages/protocol/src/index.ts';
import type { RecallReceipt, RecallReceiptPage, RecallScope, RecallRef, RecallUse, RecallTopicBrief } from '../../../../packages/protocol/src/retrieval.ts';
import type { KnowledgeStore } from './store.ts';
import type { KnowledgeSearch } from './search.ts';

const invalid = (message: string): never => { throw new CommandError('invalid_input', message); };
const key = (ref: RecallRef) => `${ref.recordId}:${ref.revisionId}`;
const requiredRefs = (receipt: RecallReceipt) => [...new Map(receipt.gaps.filter(gap => gap.kind === 'required-evidence')
  .flatMap(gap => gap.references ?? []).map(ref => [key(ref), ref])).values()];

/** Receipts retain references and accounting. Source text stays in canonical revisions. */
export class RecallStore {
  constructor(private readonly db: Database.Database, private readonly knowledge: Pick<KnowledgeStore, 'reference' | 'inspectPassage'>,
    private readonly search: Pick<KnowledgeSearch, 'references'>) {}

  requestSource(scope: RecallScope): RecallRef | undefined {
    const commandId = scope.commandId ?? (scope.taskId ? (this.db.prepare('SELECT source_command_id AS id FROM task WHERE task_id=?').get(scope.taskId) as { id: string | null } | undefined)?.id : undefined);
    return commandId ? this.db.prepare(`SELECT r.record_id AS recordId,r.revision_id AS revisionId FROM input_command c JOIN knowledge_revision r ON r.revision_id=c.source_revision_id WHERE command_id=?`)
      .get(commandId) as RecallRef | undefined : undefined;
  }

  save(receipt: RecallReceipt) {
    return this.db.transaction(() => {
      if (!receipt.id || !Array.isArray(receipt.evidence) || !receipt.scope) invalid('Invalid recall receipt.');
      if (this.db.prepare('SELECT 1 FROM recall_receipt WHERE receipt_id=?').get(receipt.id)) invalid('A recall receipt cannot be replaced.');
      const dates = this.db.prepare(`SELECT record_id AS recordId,min(recorded_at) AS first FROM knowledge_revision
        WHERE record_id IN (SELECT value FROM json_each(?)) GROUP BY record_id`).all(JSON.stringify(receipt.evidence.map(item => item.recordId))) as { recordId: string; first: string }[];
      const firstCapture = new Map(dates.map(item => [item.recordId, item.first]));
      const retained = { ...receipt, evidence: receipt.evidence.map(item => ({ ...item, capturedAt: firstCapture.get(item.recordId) ?? item.capturedAt })) };
      const refs: RecallRef[] = [...retained.evidence];
      refs.push(...requiredRefs(retained).filter(ref => this.knowledge.reference(ref.recordId, ref.revisionId)?.current));
      if (receipt.scope.commandId) {
        const source = this.db.prepare(`SELECT r.record_id AS recordId,r.revision_id AS revisionId FROM input_command c JOIN knowledge_revision r ON r.revision_id=c.source_revision_id WHERE command_id=?`)
          .get(receipt.scope.commandId) as RecallRef | undefined;
        if (source) refs.push(source);
      }
      this.db.prepare('INSERT INTO recall_receipt(receipt_id,command_id,task_id,value,created_at) VALUES(?,?,?,?,?)')
        .run(receipt.id, receipt.scope.commandId ?? null, receipt.scope.taskId ?? null, JSON.stringify(retained), receipt.createdAt);
      const insert = this.db.prepare('INSERT OR IGNORE INTO recall_dependency VALUES(?,?,?)');
      for (const ref of refs) insert.run(receipt.id, ref.recordId, ref.revisionId);
      return this.inspect(receipt.id)!;
    })();
  }

  inspect(id: string): RecallReceipt | undefined {
    const row = this.db.prepare('SELECT value FROM recall_receipt WHERE receipt_id=?').get(id) as { value: string } | undefined;
    if (!row) return undefined;
    return this.check(JSON.parse(row.value) as RecallReceipt);
  }

  check(receipt: RecallReceipt): RecallReceipt {
    const evidence = receipt.evidence.map(item => {
      const ref = this.knowledge.reference(item.recordId, item.revisionId);
      return { ...item, freshness: !ref ? 'erased' as const : ref.current ? 'current' as const : 'changed' as const };
    });
    const knownGaps = new Set(requiredRefs(receipt).map(key)), seen = new Set(evidence.map(key));
    const dependencies = this.db.prepare('SELECT record_id AS recordId,revision_id AS revisionId FROM recall_dependency WHERE receipt_id=?')
      .all(receipt.id) as RecallRef[];
    const unread = dependencies.filter(ref => knownGaps.has(key(ref)) && !seen.has(key(ref))).map(ref => {
      const current = this.knowledge.reference(ref.recordId, ref.revisionId);
      return { ...ref, freshness: !current ? 'erased' as const : current.current ? 'current' as const : 'changed' as const };
    });
    const stale = [...evidence, ...unread].filter(item => item.freshness !== 'current');
    const required = this.search.references(receipt.scope.taskId ?? '', evidence.filter(item => item.freshness === 'current').map(item => item.recordId), receipt.scope.application);
    const newRequired = required.filter(item => !seen.has(key(item.record)) && !knownGaps.has(key(item.record)) && (item.reasons.includes('instruction') || item.requiredBy.length));
    const freshness = stale.some(item => item.freshness === 'erased') ? 'erased' : stale.length || newRequired.length ? 'changed' : 'current';
    return { ...receipt, checkedAt: new Date().toISOString(), evidence, freshness,
      ...(freshness !== 'current' ? { stopReason: 'stale' as const } : {}),
      gaps: [...receipt.gaps.filter(gap => !['changed', 'erased'].includes(gap.kind)),
        ...stale.map(item => ({ kind: item.freshness === 'erased' ? 'erased' as const : 'changed' as const, message: 'Previously retrieved evidence is no longer current.', references: [{ recordId: item.recordId, revisionId: item.revisionId }] })),
        ...(newRequired.length ? [{ kind: 'changed' as const, message: 'Applicable guidance or a required qualification changed after retrieval.', references: newRequired.map(item => ({ recordId: item.record.recordId, revisionId: item.record.revisionId })) }] : [])] };
  }

  list(scope: RecallScope & { before?: number; limit?: number } = {}): RecallReceiptPage {
    const { before = Number.MAX_SAFE_INTEGER, limit = 20 } = scope;
    if (!Number.isSafeInteger(before) || before < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 40 ||
      scope.commandId !== undefined && typeof scope.commandId !== 'string' || scope.taskId !== undefined && typeof scope.taskId !== 'string') invalid('Invalid recall history page.');
    const rows = this.db.prepare(`SELECT sequence,receipt_id AS id FROM recall_receipt WHERE sequence<? AND (? IS NULL OR command_id=?) AND (? IS NULL OR task_id=?)
      AND (? IS NULL OR json_extract(value,'$.scope.application')=?) ORDER BY sequence DESC LIMIT ?`)
      .all(before, scope.commandId ?? null, scope.commandId ?? null, scope.taskId ?? null, scope.taskId ?? null, scope.application ?? null, scope.application ?? null, limit + 1) as { sequence: number; id: string }[];
    const page = rows.slice(0, limit);
    return { items: page.flatMap(row => this.inspect(row.id) ?? []), nextCursor: rows.length > limit ? page.at(-1)!.sequence : null };
  }

  mark(scope: RecallScope, use: RecallUse) {
    return this.db.transaction(() => {
      const receipt = this.inspect(use.receiptId) ?? invalid('Unknown recall receipt.');
      if (receipt.scope.commandId !== scope.commandId || receipt.scope.taskId !== scope.taskId || receipt.scope.application !== scope.application) invalid('Recall evidence belongs to another request.');
      if (!Array.isArray(use.used) || use.used.length > 256 || !Array.isArray(use.facets ?? [])) invalid('Invalid recall evidence declaration.');
      const available = new Set(receipt.evidence.map(key));
      if (use.used.some(ref => !available.has(key(ref))) || use.facets?.some(facet => !receipt.facets.some(item => item.id === facet.id) ||
        !['supported', 'inferred', 'unresolved', 'not-found'].includes(facet.status) || !Array.isArray(facet.evidence) || facet.evidence.some(ref => !available.has(key(ref))) ||
        ['supported', 'inferred'].includes(facet.status) && !facet.evidence.length)) invalid('Cite exact retrieved evidence for each supported facet.');
      if (receipt.freshness !== 'current') throw new CommandError('context_stale', 'Recall evidence changed or was erased before the answer. Retrieve the affected evidence again.');
      const used = new Set(use.used.map(key));
      if (receipt.deliveryTracked && receipt.evidence.some(item => used.has(key(item)) && !item.delivered && item.state === 'retrieved')) invalid('This evidence was omitted from the model request. Inspect it before citing it as used.');
      if (receipt.evidence.some(item => used.has(key(item)) && item.kind === 'source' && !item.passages.length && item.state === 'retrieved') ||
        use.facets?.some(facet => ['supported', 'inferred'].includes(facet.status) && facet.evidence.some(ref => !used.has(key(ref))))) invalid('Used evidence needs an exact delivered passage or an explicit inspection. Supported facets must cite used evidence.');
      const evidence = receipt.evidence.map(item => ({ ...item, state: used.has(key(item)) ? 'used' as const : item.state }));
      const updated: RecallReceipt = { ...receipt,
        evidence,
        facets: receipt.facets.map(facet => ({ ...facet, ...use.facets?.find(item => item.id === facet.id) })),
        gaps: receipt.gaps.filter(gap => !gap.facetId || !use.facets?.some(facet => facet.id === gap.facetId && ['supported', 'inferred'].includes(facet.status) && gap.kind === 'unresolved')),
        coverage: { ...receipt.coverage, used: evidence.filter(item => item.state === 'used').length, inspected: evidence.filter(item => item.state !== 'retrieved').length },
        stopReason: receipt.stopReason === 'budget' ? 'budget' : receipt.facets.some(facet => !use.facets?.some(item => item.id === facet.id && ['supported', 'inferred'].includes(item.status))) ? 'needs-evidence' : 'evidence-found' };
      this.db.prepare('UPDATE recall_receipt SET value=? WHERE receipt_id=?').run(JSON.stringify(updated), receipt.id);
      return updated;
    })();
  }

  inspected(scope: RecallScope, refs: RecallRef[]) {
    const receipt = this.list({ ...scope, limit: 1 }).items[0];
    if (!receipt) return;
    const read = new Set(refs.map(key));
    const evidence = receipt.evidence.map(item => read.has(key(item)) && item.state === 'retrieved' ? { ...item, state: 'inspected' as const } : item);
    this.db.prepare('UPDATE recall_receipt SET value=? WHERE receipt_id=?').run(JSON.stringify({ ...receipt, evidence,
      coverage: { ...receipt.coverage, inspected: evidence.filter(item => item.state !== 'retrieved').length } }), receipt.id);
  }

  delivered(scope: RecallScope, messages: { content: unknown; tool_call_id?: string; tool_calls?: { id: string; function: { name: string } }[] }[]) {
    const receipt = this.list({ ...scope, limit: 1 }).items[0];
    if (!receipt) return;
    const passages = new Map<string, { start: number; end: number }[]>(), records = new Set<string>(), inspections = new Set<string>();
    const inspectionCalls = new Set(messages.flatMap(message => message.tool_calls?.filter(call => call.function.name === 'inspect_knowledge').map(call => call.id) ?? []));
    let explicitInspection = false;
    function visit(value: unknown) {
      if (!value || typeof value !== 'object') return;
      if (Array.isArray(value)) { value.forEach(visit); return; }
      const object = value as Record<string, unknown>;
      if (typeof object.recordId === 'string' && typeof object.revisionId === 'string') {
        const id = key(object as RecallRef), content = object.content as Record<string, unknown> | undefined;
        if (content?.kind && content.kind !== 'source' && !object.recordOmitted && !object.previewTruncated && !content.previewTruncated) { records.add(id); if (explicitInspection) inspections.add(id); }
        if (typeof object.text === 'string' && object.text.length && typeof object.start === 'number' && typeof object.end === 'number' && object.end - object.start === object.text.length && !object.textOmitted) {
          const ranges = passages.get(id) ?? []; ranges.push({ start: object.start, end: object.end }); passages.set(id, ranges); if (explicitInspection) inspections.add(id);
        }
      }
      // Receipt metadata names evidence but contains no delivered source passages.
      for (const [name, child] of Object.entries(object)) if (name !== 'recall') visit(child);
    }
    for (const message of messages) if (typeof message.content === 'string') try {
      explicitInspection = inspectionCalls.has(message.tool_call_id ?? ''); visit(JSON.parse(message.content));
    } catch { /* Ordinary prose has no structured evidence receipt. */ }
    const evidence = receipt.evidence.map(item => {
      const ranges = passages.get(key(item)) ?? [];
      return { ...item, delivered: item.delivered || records.has(key(item)) || ranges.length > 0,
        state: item.state === 'retrieved' && inspections.has(key(item)) ? 'inspected' as const : item.state,
        deliveredPassages: [...new Map([...(item.deliveredPassages ?? []), ...ranges].map(range => [`${range.start}:${range.end}`, range])).values()] };
    });
    this.db.prepare('UPDATE recall_receipt SET value=? WHERE receipt_id=?').run(JSON.stringify({ ...receipt, evidence, deliveryTracked: true,
      coverage: { ...receipt.coverage, inspected: evidence.filter(item => item.state !== 'retrieved').length } }), receipt.id);
  }

  answer(scope: RecallScope, use?: RecallUse) {
    const latest = this.list({ ...scope, limit: 1 }).items[0];
    if (!latest) return [];
    if (use && use.receiptId !== latest.id) invalid('Use the latest recall receipt for this request.');
    if (latest.freshness !== 'current') throw new CommandError('context_stale', 'Relevant recall evidence changed before reply delivery.');
    if (use) this.mark(scope, use);
    return [latest.id];
  }

  briefs(topic: string): RecallTopicBrief[] {
    return (this.db.prepare('SELECT value FROM recall_topic_brief WHERE topic=? ORDER BY created_at DESC LIMIT 4').all(topic.trim().toLocaleLowerCase()) as { value: string }[]).map(row => {
      const brief = JSON.parse(row.value) as RecallTopicBrief;
      const refs = [...brief.dependencies, ...(brief.provenance ?? [])].map(ref => this.knowledge.reference(ref.recordId, ref.revisionId));
      const members = new Set(brief.dependencies.map(key));
      const required = this.search.references('', brief.dependencies.map(item => item.recordId));
      const freshness = refs.some(ref => !ref) ? 'erased' : refs.some(ref => !ref!.current) || required.some(item => !members.has(key(item.record)) && (item.requiredBy.length || item.reasons.includes('instruction'))) ? 'changed' : 'current';
      return { ...brief, freshness, ...(freshness !== 'current' ? { passages: [] } : {}) };
    });
  }

  maintainBrief(topic: string, dependencies: RecallRef[], passages: RecallTopicBrief['passages'], unresolved: string[], provenance: RecallRef[] = []) {
    if (!topic.trim() || !dependencies.length || dependencies.length > 32 || passages.length > 32 || passages.reduce((sum, item) => sum + item.text.length, 0) > 16_000) invalid('Invalid bounded topic brief.');
    return this.db.transaction(() => {
      if ([...dependencies, ...provenance].some(ref => !this.knowledge.reference(ref.recordId, ref.revisionId)?.current)) throw new CommandError('context_stale', 'Topic brief dependencies changed.');
      const members = new Set(dependencies.map(key));
      if (passages.some(passage => !members.has(key(passage)))) invalid('A topic passage must cite a dependency.');
      for (const passage of passages) {
        const original = this.knowledge.inspectPassage(passage.recordId, passage.revisionId, passage.start, passage.end);
        if (!original || !('passages' in original) || original.passages[0]?.text !== passage.text) invalid('A topic brief must retain exact original passages.');
      }
      const normalized = topic.trim().toLocaleLowerCase();
      const previous = this.briefs(normalized)[0];
      if (previous?.freshness === 'current' && JSON.stringify(previous.dependencies) === JSON.stringify(dependencies) && JSON.stringify(previous.passages) === JSON.stringify(passages) && JSON.stringify(previous.unresolved) === JSON.stringify(unresolved) && JSON.stringify(previous.provenance ?? []) === JSON.stringify(provenance)) return previous;
      const brief: RecallTopicBrief = { id: randomUUID(), topic: normalized, createdAt: new Date().toISOString(), dependencies, passages, unresolved, freshness: 'current', ...(provenance.length ? { provenance } : {}) };
      this.db.prepare('DELETE FROM recall_topic_brief WHERE topic=?').run(normalized);
      this.db.prepare('INSERT INTO recall_topic_brief VALUES(?,?,?,?)').run(brief.id, normalized, JSON.stringify(brief), brief.createdAt);
      for (const ref of [...new Map([...dependencies, ...provenance].map(item => [key(item), item])).values()]) this.db.prepare('INSERT INTO recall_brief_dependency VALUES(?,?,?)').run(brief.id, ref.recordId, ref.revisionId);
      return brief;
    })();
  }
}

export type RecallMethod = keyof RecallStore;
export type RecallStoreRequest = { [K in RecallMethod]: { method: K; args: Parameters<RecallStore[K]> } }[RecallMethod];
export function executeRecall(store: RecallStore, request: RecallStoreRequest): unknown { return Reflect.apply(store[request.method], store, request.args); }
