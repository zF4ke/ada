import type { WorkAttempt } from '../../../../packages/protocol/src/work.ts';

const completionEvidencePolicy = { recentOperationLimit: 8 } as const;
const consequentialTools = new Set(['write_file', 'edit_file', 'apply_patch', 'run_shell', 'exec_command', 'write_stdin', 'import_sources', 'browser_act', 'browser_open', 'browser_upload', 'browser_download', 'register_toolkit', 'toolkit_action', 'restore_toolkit']);

export class CompletionEvidenceError extends Error {
  readonly feedback: { error: string; code: 'invalid_completion_evidence'; successfulOperations: { operationId: string; adapter: string }[]; instruction: string };
  constructor(history: WorkAttempt[], message: string) {
    const successfulOperations = history.filter(item => !['model', 'finish_task'].includes(item.adapter) && item.outcome === 'succeeded' && item.released)
      .slice(-completionEvidencePolicy.recentOperationLimit).map(item => ({ operationId: item.operationId, adapter: item.adapter }));
    super(`${message} Recent successful operations: ${JSON.stringify(successfulOperations)}.`);
    this.feedback = { error: this.message, code: 'invalid_completion_evidence', successfulOperations,
      instruction: 'Copy the exact operationId values for checks supporting the result into evidence. Do not use descriptions, tool names or native call IDs. read_task_history can retrieve older operation results.' };
  }
}

export function validateCompletionEvidence(history: WorkAttempt[], evidence: string[]) {
  if (evidence.some(id => !history.some(item => item.operationId === id && item.outcome === 'succeeded' && item.released))) {
    throw new CompletionEvidenceError(history, 'Completion evidence must name observed successful operations from this task.');
  }
  if (!evidence.length && history.some(item => consequentialTools.has(item.adapter))) {
    throw new CompletionEvidenceError(history, 'Verify the produced result and cite the supporting operation before finishing.');
  }
}
