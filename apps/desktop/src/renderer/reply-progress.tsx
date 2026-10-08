import { useEffect, useState } from 'react';
import type { ConversationProgress } from '../../../../packages/protocol/src/conversation-progress.ts';
import { Icon } from './design-system/components.tsx';

const POLL_INTERVAL_MS = 1000;
const ELAPSED_VISIBLE_MS = 4000;
const phaseLabels: Record<ConversationProgress['phase'], string> = {
  preparing: 'Preparing context', waiting: 'Waiting for model', reasoning: 'Thinking',
  responding: 'Writing reply', 'tool-proposal': 'Preparing an action', retrieving: 'Reading memory',
  validating: 'Checking response', correcting: 'Correcting response', retrying: 'Waiting to retry',
};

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
        if (alive) setProgress(items.find(item => item.commandId === commandId));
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
  const label = progress ? phaseLabels[progress.phase] : pending ? 'Waiting for Ada' : 'Waiting for model';
  const detail = progress?.phase === 'retrying' && retrySeconds > 0 ? `in ${retrySeconds}s`
    : elapsed >= ELAPSED_VISIBLE_MS ? elapsedLabel(elapsed) : undefined;
  return <span className="reply-activity">
    <span className="thinking-mark" aria-hidden="true"><Icon name="spark" /></span>
    <span className="thinking-label" role="status">{label}</span>
    {detail && <span className="reply-elapsed" aria-label={progress?.phase === 'retrying' ? `Retry ${detail}` : `${detail} elapsed`}>{detail}</span>}
  </span>;
}
