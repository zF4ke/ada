import { CommandError } from './index.ts';
import { parseScheduleSpec, type ScheduleSpec } from './schedules.ts';
import { parseInteractiveDocument, type InteractiveDocument } from './interactive.ts';

export type SourceSpan = { start: number; end: number; quote: string };
type Evidence = { span: SourceSpan };
export type Consequence = Evidence & (
  { kind: 'note' | 'tentative'; meaning: string } |
  { kind: 'reply'; text: string; view?: InteractiveDocument } |
  { kind: 'clarify'; text: string } |
  { kind: 'start'; goal: string; summary?: string; contextFrom?: { taskId:string; revision:number }; coordinateWith?: { taskId: string; revision: number }[] } |
  { kind: 'schedule'; spec: ScheduleSpec } |
  { kind: 'schedule-control'; scheduleId: string; revision: number; action: 'pause' | 'resume' | 'cancel' | 'edit'; spec?: ScheduleSpec } |
  { kind: 'steer'; taskId: string; revision: number; goal: string } |
  { kind: 'stop' | 'pause' | 'resume'; taskId: string; revision: number } |
  { kind: 'hold'; taskId: string; revision: number; question: string } |
  { kind: 'resolve'; taskId: string; sourceCommandId: string; resolution: 'applied' | 'withdrawn' }
);
export type Handling = {
  recallIds?: string[];
  deliveries?: { sequence: number; at: string }[];
  commandId: string; revision: number; status: 'pending' | 'interpreting' | 'handled' | 'needs_input' | 'failed';
  taskReplies?: { ordinal: number; taskId: string }[];
  consequences: Consequence[]; taskIds: string[]; knowledgeIds?: string[]; error?: string; deleted?: true; retryAt?: string; stopped?: true;
};
export type HandlingEvent = { kind: 'input.handled'; sequence: number; handling: Handling };

const uuid = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const invalid = (): never => { throw new CommandError('invalid_input', 'Invalid interpretation or source evidence.'); };
/** Resolve a unique verbatim quotation in this source, without inferring or changing its meaning. */
export function resolveSourceSpan(raw: unknown, source: string): SourceSpan {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => !['start', 'end', 'quote'].includes(key))) return invalid();
  const span = raw as SourceSpan;
  if (!Number.isSafeInteger(span.start) || !Number.isSafeInteger(span.end) || span.start < 0 || span.end <= span.start || typeof span.quote !== 'string' || !span.quote) return invalid();
  if (span.end <= source.length && source.slice(span.start, span.end) === span.quote) return { ...span };
  const start = source.indexOf(span.quote);
  if (start < 0 || source.indexOf(span.quote, start + 1) !== -1) return invalid();
  return { start, end: start + span.quote.length, quote: span.quote };
}
/** Validates the proposal's shape and exact evidence. Semantic quality needs separate evaluation. */
export function parseConsequences(raw: unknown, source: string): Consequence[] {
  if (!Array.isArray(raw) || raw.length > 64) return invalid();
  const targets = new Set<string>();
  return raw.map(proposal => {
    const value = proposal && typeof proposal === 'object' ? { ...proposal } : proposal;
    if (!value || typeof value !== 'object' || !value.span || typeof value.span !== 'object') return invalid();
    const span = resolveSourceSpan(value.span, source);
    value.span = span;
    const base = ['kind', 'span'];
    const fields: Record<string, string[]> = {
      note: ['meaning'], tentative: ['meaning'], reply: ['text', 'view'], clarify: ['text'], start: ['goal', 'summary', 'coordinateWith', 'contextFrom'],
      schedule: ['spec'], 'schedule-control': ['scheduleId', 'revision', 'action', 'spec'],
      steer: ['taskId', 'revision', 'goal'], stop: ['taskId', 'revision'], pause: ['taskId', 'revision'], resume: ['taskId', 'revision'],
      hold: ['taskId', 'revision', 'question'], resolve: ['taskId', 'sourceCommandId', 'resolution'],
    };
    const allowed = typeof value.kind === 'string' && Object.hasOwn(fields, value.kind) ? fields[value.kind] : undefined;
    if (!allowed || Object.keys(value).some(key => ![...base, ...allowed].includes(key)) || Object.keys(span).some(key => !['start', 'end', 'quote'].includes(key))) return invalid();
    for (const key of allowed) {
      if(key==='summary'){
        if(value.summary===undefined)continue;
        if(typeof value.summary!=='string'||value.summary.length>64_000)return invalid();
        if(!value.summary.trim())delete value.summary;
        continue;
      }
      if (key === 'contextFrom') {
        const context=value.contextFrom;
        if(context!==undefined&&(!context||typeof context!=='object'||Array.isArray(context)||Object.keys(context).some(field=>!['taskId','revision'].includes(field))||!uuid(context.taskId)||!Number.isSafeInteger(context.revision)||context.revision<1))return invalid();
        continue;
      }
      if (key === 'coordinateWith') {
        if (value.coordinateWith !== undefined && (!Array.isArray(value.coordinateWith) || value.coordinateWith.length > 20 ||
          value.coordinateWith.some((peer: unknown) => !peer || typeof peer !== 'object' ||
            Object.keys(peer).some(field => !['taskId', 'revision'].includes(field)) ||
            !uuid((peer as { taskId?: unknown }).taskId) || !Number.isSafeInteger((peer as { revision?: unknown }).revision) || (peer as { revision: number }).revision < 1) ||
          new Set(value.coordinateWith.map((peer: { taskId: string }) => peer.taskId.toLowerCase())).size !== value.coordinateWith.length)) return invalid();
        continue;
      }
      if (key === 'view') {
        if (value.view !== undefined) {
          try { value.view = parseInteractiveDocument(value.view); }
          catch (error) { throw new CommandError('invalid_input', error instanceof Error ? error.message : 'Invalid interactive reply.'); }
        }
        continue;
      }
      if (key === 'spec') {
        if (value.kind === 'schedule-control' && value.action !== 'edit') { if (value.spec !== undefined) return invalid(); }
        else parseScheduleSpec(value.spec);
        continue;
      }
      if (key === 'revision') { if (!Number.isSafeInteger(value[key]) || value[key] < 1) return invalid(); }
      else if (key === 'taskId' || key === 'sourceCommandId' || key === 'scheduleId') { if (!uuid(value[key])) return invalid(); }
      else if (typeof value[key] !== 'string' || !value[key].trim() || value[key].length > 64_000) return invalid();
    }
    if (value.kind === 'resolve' && !['applied', 'withdrawn'].includes(value.resolution)) return invalid();
    if (value.kind === 'schedule-control' && !['pause', 'resume', 'cancel', 'edit'].includes(value.action)) return invalid();
    if (value.taskId && value.kind !== 'resolve') {
      if (targets.has(value.taskId)) return invalid();
      targets.add(value.taskId);
    }
    return structuredClone(value) as Consequence;
  });
}
