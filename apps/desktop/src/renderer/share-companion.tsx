import { useEffect, useRef } from 'react';
import { maxTextLength, type Snapshot } from '../../../../packages/protocol/src/index.ts';
import type { ScreenShare } from '../../../../packages/protocol/src/screen-sharing.ts';
import { IconButton, TextButton } from './design-system/components.tsx';
import './share-companion.css';

export function ShareCompanion({ share, muted, snapshot, draft, submitting, error, onDraft, onSubmit, stop }: {
  share: ScreenShare; muted: boolean; snapshot?: Snapshot; draft: string; submitting: boolean; error?: string;
  onDraft(text: string): void; onSubmit(): void; stop(): void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const replies = snapshot?.messages.flatMap(message => snapshot.handling?.find(item => item.commandId === message.commandId)?.consequences
    .flatMap(item => item.kind === 'reply' || item.kind === 'clarify' ? [item.text] : item.kind === 'hold' ? [item.question] : []) ?? []) ?? [];
  const recent = replies.slice(-8);
  const task = (snapshot?.tasks ?? []).filter(item => !item.parentId && (['ready', 'running', 'recovering', 'waiting'].includes(item.status) || Date.parse(item.updatedAt) >= Date.parse(share.startedAt))).at(-1);
  const result = (task?.continuation as { result?: { summary?: string } } | null)?.result;
  const taskText = task && (result?.summary ?? task.waitReason ?? (task.status === 'completed' ? undefined : task.goal));
  useEffect(() => { scroll.current?.scrollTo({ top: scroll.current.scrollHeight }); }, [recent.join('\n'), task?.revision, taskText]);
  return <main className="share-companion">
    <div className="drag-strip" aria-hidden="true" />
    <header className="share-companion-header">
      <span className="share-companion-title">Ada</span>
      <TextButton onClick={stop}>Stop sharing</TextButton>
    </header>
    <p className="share-companion-source" title={share.name}>{share.name}</p>
    <div className="share-companion-replies" ref={scroll} aria-label="Recent replies from Ada" aria-live="polite">
      {taskText && <p className="share-companion-task">{taskText}</p>}
      {recent.map((text, index) => <p key={index}>{text}</p>)}
    </div>
    {muted && <p className="share-companion-warning" role="status">Shared source unavailable.</p>}
    {error && <p className="share-companion-warning" role="alert">{error}</p>}
    <form className="share-companion-composer" onSubmit={event => { event.preventDefault(); onSubmit(); }}>
      <label className="sr-only" htmlFor="share-input">Message Ada</label>
      <textarea id="share-input" rows={2} value={draft} maxLength={maxTextLength} placeholder="Message Ada…" onChange={event => onDraft(event.target.value)} onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); onSubmit(); }
      }} />
      <IconButton icon="send" variant="primary" label="Send message" type="submit" disabled={!draft.trim() || submitting} />
    </form>
  </main>;
}
