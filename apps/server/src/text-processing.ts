import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import type { TextSegment } from './knowledge/segments.ts';
import { ModelError } from './models/json.ts';

export type TextJob = { kind: 'segment'; text: string } | { kind: 'validate'; inputs: string[] };
export type TextResult = { kind: 'segments'; segments: TextSegment[] } | { kind: 'validated'; tokens: number } | { kind: 'error'; message: string; code?: string };

/** Tokenization never blocks HTTP controls or the serialized persistence writer. */
async function processText(job: TextJob, signal: AbortSignal): Promise<TextResult> {
  signal.throwIfAborted();
  const worker = new Worker(join(__dirname, 'text-worker.cjs'), { workerData: job });
  try {
    return await new Promise<TextResult>((resolve, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      worker.once('message', (message: TextResult) => {
        signal.removeEventListener('abort', abort);
        if (signal.aborted) reject(signal.reason);
        else if (message.kind === 'error') reject(message.code ? new ModelError(message.code, message.message) : new Error(message.message));
        else resolve(message);
      });
      worker.once('error', error => { signal.removeEventListener('abort', abort); reject(error); });
      worker.once('exit', () => { signal.removeEventListener('abort', abort); reject(new Error('Text processing exited before returning a result.')); });
    });
  } finally { await worker.terminate(); }
}

export async function segmentInWorker(text: string, signal: AbortSignal) {
  const result = await processText({ kind: 'segment', text }, signal);
  if (result.kind !== 'segments') throw new Error('Text processing returned an unexpected segmentation result.');
  return result.segments;
}
export async function validateEmbeddingInWorker(inputs: string[], signal: AbortSignal) {
  const result = await processText({ kind: 'validate', inputs }, signal);
  if (result.kind !== 'validated') throw new Error('Text processing returned an unexpected validation result.');
  return result.tokens;
}
