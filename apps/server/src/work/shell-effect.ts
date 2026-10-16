import type { WorkAttempt } from '../../../../packages/protocol/src/work.ts';

/** A launch receipt proves admission, while its owned process still holds its leases. */
export function liveShellEffect(attempt: Pick<WorkAttempt, 'id' | 'adapter' | 'outcome' | 'released' | 'result' | 'sentAt'>) {
  const result = attempt.result as { session?: { id?: unknown; state?: unknown } } | null;
  return ['exec_command', 'run_shell'].includes(attempt.adapter) && attempt.outcome === 'succeeded' && !attempt.released && !!attempt.sentAt &&
    result?.session?.id === attempt.id && result.session.state === 'running';
}

// Kept beside the runtime predicate so scheduling and recovery share the same contract.
export const liveShellEffectSql = `coalesce((o.adapter IN ('exec_command','run_shell') AND a.outcome='succeeded' AND a.released=0 AND a.sent_at IS NOT NULL
  AND json_extract(a.result,'$.session.id')=a.attempt_id AND json_extract(a.result,'$.session.state')='running'),0)`;
