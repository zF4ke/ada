import { useEffect, useState } from 'react';
import type { ConversationProgress } from '../../../../packages/protocol/src/conversation-progress.ts';
import { Icon } from './design-system/components.tsx';
import { Disclosure } from './design-system/disclosure.tsx';

const POLL_INTERVAL_MS = 1000;
const ELAPSED_VISIBLE_MS = 4000;
const phaseLabels: Record<ConversationProgress['phase'], string> = {
  preparing: 'Preparing context', waiting: 'Waiting for model', reasoning: 'Thinking',
  responding: 'Writing reply', 'tool-proposal': 'Preparing an action', retrieving: 'Reading memory',
  validating: 'Checking response', correcting: 'Correcting response', retrying: 'Waiting to retry',
};
const retryLabels = {
  correction: 'The response did not match the required format. Ada is correcting it.',
  rate_limited: 'The provider is limiting requests.',
  connection: 'The provider request failed temporarily.',
  missing_tool: 'The model did not return the required action.',
} satisfies Record<NonNullable<ConversationProgress['retryReason']>, string>;

function elapsedLabel(milliseconds: number): string {
  const seconds = Math.floor(milliseconds / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

export function ReplyProgress({ commandId, pending }: { commandId: string; pending: boolean }) {
  const [progress, setProgress] = useState<ConversationProgress>();
  const [clock, setClock] = useState(() => Date.now());
  const [mountedAt] = useState(() => Date.now());
  useEffect(() => {
    let alive = true, reading = false;
    const read = async () => {
      setClock(Date.now());
      if (reading || document.hidden) return;
      reading = true;
      try {
        const items = await window.ada.conversationProgress();
        const next = items.find(item => item.commandId === commandId);
        if (alive) setProgress(previous => next ? { ...next, thinking: next.thinking ?? previous?.thinking } : previous);
      } catch { /* Connection recovery owns failures. Keep the pending indication. */ }
      finally { reading = false; }
    };
    void read();
    const timer = setInterval(() => void read(), POLL_INTERVAL_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [commandId]);
  const parsedStart = progress?.startedAt ? Date.parse(progress.startedAt) : NaN;
  const elapsed = Math.max(0, clock - (Number.isFinite(parsedStart) ? parsedStart : mountedAt));
  const retryAt = progress?.retryAt ? Date.parse(progress.retryAt) : NaN;
  const retrySeconds = Number.isFinite(retryAt) ? Math.max(0, Math.ceil((retryAt - clock) / 1000)) : 0;
  const label = progress?.failure && progress.phase === 'waiting' ? 'Provider unavailable' : progress ? phaseLabels[progress.phase] : pending ? 'Waiting for Ada' : 'Waiting for model';
  const detail = progress?.phase === 'retrying' ? retrySeconds > 0 ? `in ${retrySeconds}s` : 'now'
    : elapsed >= ELAPSED_VISIBLE_MS ? elapsedLabel(elapsed) : undefined;
  const activity = <span className="reply-activity">
    <span className="thinking-mark" aria-hidden="true"><Icon name="spark" /></span>
    <span className="thinking-label" role="status">{label}</span>
    {detail && <span className="reply-elapsed" aria-label={progress?.phase === 'retrying' ? `Retry ${detail}` : `${detail} elapsed`}>{detail}</span>}
  </span>;
  return <div className="reply-progress">
    {progress?.thinking?.text ? <Disclosure className="reply-thinking" title={activity} triggerLabel={`${label}${detail ? `, ${detail}` : ''}`}>
      <div className="reply-thinking-text" role="region" aria-label={progress.thinking.kind === 'summary' ? 'Provider thinking summary' : 'Provider thinking'}>{progress.thinking.text}</div>
      {progress.thinking.truncated && <small className="reply-thinking-limit">Only part of the provider's thinking is shown.</small>}
    </Disclosure> : activity}
    {progress?.failure && <p className="reply-retry-reason reply-provider-error" role="alert">{progress.failure.message}{progress.failure.code === 'model_unavailable' && ' Choose another model to continue; this message will then be answered.'}</p>}
    {!progress?.failure && progress?.retryReason && (progress.phase === 'retrying' || ['correction', 'missing_tool'].includes(progress.retryReason)) &&
      <p className="reply-retry-reason">{retryLabels[progress.retryReason]}</p>}
  </div>;
}
