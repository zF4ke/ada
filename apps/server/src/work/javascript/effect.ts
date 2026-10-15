import type { WorkAttempt } from '../../../../../packages/protocol/src/work.ts';
import type { JavaScriptResult } from './protocol.ts';

export function liveJavaScriptEffect(attempt: Pick<WorkAttempt, 'id' | 'adapter' | 'outcome' | 'released' | 'result' | 'sentAt'>) {
  const result = attempt.result as JavaScriptResult | null;
  return attempt.adapter === 'javascript' && attempt.outcome === 'succeeded' && !attempt.released && Boolean(attempt.sentAt) &&
    result?.cell?.id === attempt.id && result.cell.state === 'running' && result.session.state === 'running';
}
export const liveJavaScriptEffectSql = `coalesce((o.adapter='javascript' AND a.outcome='succeeded' AND a.released=0 AND a.sent_at IS NOT NULL
  AND json_extract(a.result,'$.cell.id')=a.attempt_id AND json_extract(a.result,'$.cell.state')='running'
  AND json_extract(a.result,'$.session.state')='running'),0)`;
