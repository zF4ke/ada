import { useId, useState } from 'react';
import { Icon } from './design-system/components.tsx';
import { TaskThreadEvidence } from './task-thread-evidence.tsx';
import { toolPresentation } from './task-tool-presentation.ts';

export function TaskToolRow({ taskId, attemptId, name, preview, outcome, call, at }: {
  taskId: string; attemptId: string; name: string; preview?: string | null; outcome: string; call?: number; at: string;
}) {
  const [open, setOpen] = useState(false), details = useId(), presentation = toolPresentation(name);
  const status = outcome === 'succeeded' ? 'Completed' : outcome === 'pending' ? 'Working' : outcome === 'proposed' ? 'Requested' : outcome === 'cancelled' ? 'Cancelled' : outcome === 'failed' ? 'Failed' : 'Uncertain';
  return <div className="task-thread-tool" data-open={open} data-outcome={outcome}>
    <button type="button" className="task-tool-row" aria-expanded={open} aria-controls={details}
      aria-label={`${presentation.label}${preview ? `: ${preview}` : ''}. ${status}`} onClick={() => setOpen(value => !value)}>
      <Icon name={presentation.icon} /><span className="task-tool-label">{presentation.label}</span>
      {preview && <code className="task-tool-preview" title={preview}>{preview}</code>}
      <span className="task-tool-status" title={status}>{outcome === 'succeeded' ? <Icon name="check" /> : outcome === 'pending' ? <><Icon name="clock" /><span>{status}</span></> : outcome === 'proposed' ? <span>{status}</span> : <><Icon name="alert" /><span>{status}</span></>}</span>
      <time dateTime={at}>{new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
    </button>
    {open && <div id={details} className="task-tool-details"><TaskThreadEvidence taskId={taskId} attemptId={attemptId} call={call} /></div>}
  </div>;
}
