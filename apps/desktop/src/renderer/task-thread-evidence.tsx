import { useEffect, useRef, useState } from 'react';
import type { TaskThreadEvidence, TaskThreadEvidenceQuery } from '../../../../packages/protocol/src/task-thread.ts';
import { InlineNotice, TextButton } from './design-system/components.tsx';
import { ScrollLoader } from './scroll-loader.tsx';

export function TaskThreadEvidence({ taskId, attemptId, call }: { taskId: string; attemptId: string; call?: number }) {
  const [page, setPage] = useState<TaskThreadEvidence>({ fields: [], nextCursor: null }), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  const generation = useRef(0), failedQuery = useRef<TaskThreadEvidenceQuery>({}), inFlight = useRef(false);
  async function load(query: TaskThreadEvidenceQuery = {}) {
    if (inFlight.current) return;
    inFlight.current = true;
    const epoch = generation.current;
    setBusy(true);
    try {
      const next = await window.ada.taskThreadEvidence(taskId, attemptId, { ...(call !== undefined ? { call } : {}), ...query });
      if (generation.current !== epoch) return;
      setPage(previous => query.field !== undefined ? { ...previous, fields: previous.fields.map(field => field.cursor === query.field && next.fields[0] ? { ...next.fields[0], text: field.text + next.fields[0].text } : field) } :
        { fields: [...previous.fields, ...next.fields], nextCursor: next.nextCursor });
      setError(undefined);
    } catch { if (generation.current === epoch) { failedQuery.current = query; setError('Could not load tool details.'); } }
    finally { if (generation.current === epoch) { inFlight.current = false; setBusy(false); } }
  }
  useEffect(() => { generation.current++; inFlight.current = false; setPage({ fields: [], nextCursor: null }); setError(undefined); void load(); return () => { generation.current++; }; }, [taskId, attemptId, call]);
  return <div className="task-thread-evidence">
    {error && <InlineNotice tone="danger">{error}<TextButton disabled={busy} onClick={() => void load(failedQuery.current)}>Retry</TextButton></InlineNotice>}
    {page.fields.map(field => <div key={field.cursor}><span className="task-thread-field">{field.path.replace(/^\$\./, '')}</span><pre>{field.text}</pre>
      {field.nextOffset !== null && <TextButton disabled={busy} onClick={() => void load({ field: field.cursor, offset: field.nextOffset! })}>Read more</TextButton>}</div>)}
    {busy && <p role="status">Loading details...</p>}
    <ScrollLoader cursor={page.nextCursor} busy={busy} error={error} load={() => load({ after: page.nextCursor! })} label="Loading more fields…" />
    {!busy && !page.fields.length && !error && <p>No displayable fields.</p>}
  </div>;
}
