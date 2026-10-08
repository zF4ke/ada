import type { ModelStreamEvent } from './stream.ts';

type ProgressEvent = Extract<ModelStreamEvent, { kind: 'progress' }>;
const phaseOrder = { reasoning: 0, responding: 1, 'tool-proposal': 2 } as const;

/** Bridge callback notifications into the same stream as the awaited terminal result. */
export async function* progressStream<T>(run: (report: (phase: ProgressEvent['phase']) => void) => Promise<T>): AsyncGenerator<ModelStreamEvent, T> {
  const pending: ProgressEvent[] = [];
  let wake: (() => void) | undefined, settled = false, result: T | undefined, failure: unknown, rejected = false;
  let lastPhase: ProgressEvent['phase'] | undefined;
  const completion = run(phase => {
    if (settled || lastPhase && phaseOrder[phase] <= phaseOrder[lastPhase]) return;
    lastPhase = phase;
    pending.push({ kind: 'progress', phase }); wake?.();
  }).then(value => { result = value; }, error => { rejected = true; failure = error; }).finally(() => { settled = true; wake?.(); });
  try {
    while (!settled || pending.length) {
      if (pending.length) { yield pending.shift()!; continue; }
      await new Promise<void>(resolve => { wake = resolve; }); wake = undefined;
    }
    if (rejected) throw failure;
    return result as T;
  } finally { await completion; }
}
