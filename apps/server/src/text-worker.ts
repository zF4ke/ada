import { parentPort, workerData } from 'node:worker_threads';
import { segmentText } from './knowledge/segments.ts';
import { validateEmbeddingInputs } from './models/embedding-input.ts';
import { ModelError } from './models/json.ts';
import type { TextJob, TextResult } from './text-processing.ts';

const job: TextJob = workerData;
let result: TextResult;
try {
  result = job.kind === 'segment' ? { kind: 'segments', segments: segmentText(job.text) } : { kind: 'validated', tokens: validateEmbeddingInputs(job.inputs) };
} catch (error) {
  result = { kind: 'error', message: error instanceof Error ? error.message : 'Text processing failed.', ...(error instanceof ModelError ? { code: error.code } : {}) };
}
parentPort!.postMessage(result);
parentPort!.close();
