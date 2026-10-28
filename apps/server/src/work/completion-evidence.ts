import type { WorkAttempt } from '../../../../packages/protocol/src/work.ts';
import type { ModelAttempt, NativePublicWebGrant } from '../../../../packages/protocol/src/models.ts';
import { isDeepStrictEqual } from 'node:util';

export function successfulNativeWeb(attempt: WorkAttempt) {
  if (attempt.adapter !== 'model' || attempt.outcome !== 'succeeded' || !attempt.released) return false;
  const request = attempt.request as { nativePublicWeb?: NativePublicWebGrant; model?: string } | null;
  const result = attempt.result as ModelAttempt | null, evidence = result?.nativePublicWeb, grant = request?.nativePublicWeb;
  return Boolean(grant && evidence && evidence.binding && Array.isArray(evidence.observations) && result?.status === 'complete' && grant.version === 1 && grant.policy === 'codex-native-public-web-v1' &&
    grant.taskId === attempt.taskId && grant.operationId === attempt.operationId && grant.taskRevision === attempt.taskRevision && grant.generation === attempt.generation &&
    isDeepStrictEqual(grant, evidence.grant) && evidence.turnCompleted === true && evidence.derived === true && evidence.originalBodies === false &&
    evidence.binding.providerBase === 'https://chatgpt.com/backend-api/codex' && evidence.binding.executableVersion === '0.165.0' &&
    /^[a-f0-9]{64}$/.test(evidence.binding.account) && /^[a-f0-9]{64}$/.test(evidence.binding.catalog) &&
    request?.model === `codex/${evidence.binding.model}` && evidence.observations.length > 0 && evidence.observations.every(item => item && item.state === 'completed' && item.threadId && item.turnId));
}

const completionEvidencePolicy = { recentOperationLimit: 8 } as const;
const consequentialTools = new Set(['write_file', 'edit_file', 'apply_patch', 'run_shell', 'exec_command', 'write_stdin', 'import_sources', 'browser_act', 'browser_open', 'browser_upload', 'browser_download', 'register_toolkit', 'toolkit_action', 'restore_toolkit']);

export class CompletionEvidenceError extends Error {
  readonly feedback: { error: string; code: 'invalid_completion_evidence'; successfulOperations: { operationId: string; adapter: string }[]; instruction: string };
  constructor(history: WorkAttempt[], message: string) {
    const successfulOperations = history.filter(item => (!['model', 'finish_task'].includes(item.adapter) || successfulNativeWeb(item)) && item.outcome === 'succeeded' && item.released)
      .slice(-completionEvidencePolicy.recentOperationLimit).map(item => ({ operationId: item.operationId, adapter: item.adapter }));
    super(`${message} Recent successful operations: ${JSON.stringify(successfulOperations)}.`);
    this.feedback = { error: this.message, code: 'invalid_completion_evidence', successfulOperations,
      instruction: 'Copy the exact operationId values for checks supporting the result into evidence. Do not use descriptions, tool names or native call IDs. read_task_history can retrieve older operation results.' };
  }
}

export function validateCompletionEvidence(history: WorkAttempt[], evidence: string[], requiresOwnedVerification = false) {
  if (evidence.some(id => history.some(item => item.operationId === id && item.adapter === 'model' && !successfulNativeWeb(item)))) {
    throw new CompletionEvidenceError(history, 'Model text alone is not verification. Cite an observed operation or an admitted native web read.');
  }
  if (evidence.some(id => !history.some(item => item.operationId === id && item.outcome === 'succeeded' && item.released))) {
    throw new CompletionEvidenceError(history, 'Completion evidence must name observed successful operations from this task.');
  }
  if (!evidence.length && history.some(item => consequentialTools.has(item.adapter))) {
    throw new CompletionEvidenceError(history, 'Verify the produced result and cite the supporting operation before finishing.');
  }
  const coordinationOnly = new Set(['model','finish_task','delegate_task','inspect_child_tasks','await_child_tasks','inspect_task_coordination','send_task_message','steer_child_task']);
  if (requiresOwnedVerification && !history.some(item=>evidence.includes(item.operationId)&&item.outcome==='succeeded'&&item.released&&(!coordinationOnly.has(item.adapter)||successfulNativeWeb(item)))) {
    throw new CompletionEvidenceError(history.filter(item=>!coordinationOnly.has(item.adapter)),'A child did not complete its scope. Handle that scope inline or reuse the child, then cite an owned verification of the complete owner outcome. Child failure or delegation alone is not verification.');
  }
}
