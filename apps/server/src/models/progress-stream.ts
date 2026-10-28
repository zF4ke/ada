import type { ModelStreamEvent } from './stream.ts';
import { visibleThinkingPolicy } from './visible-thinking.ts';

type ProgressEvent = Extract<ModelStreamEvent, { kind: 'progress' }>;
type ThinkingEvent = Extract<ModelStreamEvent, { kind: 'thinking' }>;
export type ModelProgressReport = (phase: ProgressEvent['phase'], thinking?: { text: string; kind: 'reasoning' | 'summary' }) => void;
const phaseOrder = { reasoning: 0, responding: 1, 'tool-proposal': 2 } as const;

/** Bridge callback notifications into the same stream as the awaited terminal result. */
export async function* progressStream<T>(run: (report: ModelProgressReport, observe: (event: Extract<ModelStreamEvent, { kind: 'native-public-web' }>) => void) => Promise<T>): AsyncGenerator<ModelStreamEvent, T> {
  const pending: ModelStreamEvent[] = [];
  let wake: (() => void) | undefined, settled = false, result: T | undefined, failure: unknown, rejected = false;
  let lastPhase: ProgressEvent['phase'] | undefined;
  const completion = run((phase, thinking) => {
    if (settled) return;
    if (!lastPhase || phaseOrder[phase] > phaseOrder[lastPhase]) { lastPhase = phase; pending.push({ kind: 'progress', phase }); }
    if (thinking?.text) {
      const prior = pending.find(event => event.kind === 'thinking' && event.thinkingKind === thinking.kind) as ThinkingEvent | undefined;
      if (prior) { const combined = prior.text + thinking.text; prior.text = combined.slice(0, visibleThinkingPolicy.maximumCharacters); if (combined.length > visibleThinkingPolicy.maximumCharacters) prior.truncated = true; }
      else pending.push({ kind: 'thinking', text: thinking.text.slice(0, visibleThinkingPolicy.maximumCharacters), thinkingKind: thinking.kind, ...(thinking.text.length > visibleThinkingPolicy.maximumCharacters ? { truncated: true } : {}) });
    }
    wake?.();
  }, event => { if (!settled) { pending.push(event); wake?.(); } }).then(value => { result = value; }, error => { rejected = true; failure = error; }).finally(() => { settled = true; wake?.(); });
  try {
    while (!settled || pending.length) {
      if (pending.length) { yield pending.shift()!; continue; }
      await new Promise<void>(resolve => { wake = resolve; }); wake = undefined;
    }
    if (rejected) throw failure;
    return result as T;
  } finally { await completion; }
}
