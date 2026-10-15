import { AttachmentChips, type useAttachments } from './attachments.tsx';
import { useEffect, useRef } from 'react';
import { maxTextLength, type Snapshot, type PendingInput } from '../../../../packages/protocol/src/index.ts';
import type { ScreenShare } from '../../../../packages/protocol/src/screen-sharing.ts';
import { IconButton, InlineNotice, TextButton } from './design-system/components.tsx';
import './share-companion.css';
import { InteractiveView } from './interactive-view.tsx';

export function ShareCompanion({ share, muted, lastFrame, snapshot, outbox = [], draft, attachments, submitting, error, onDraft, onSubmit, stop }: {
  share: ScreenShare; muted: boolean; snapshot?: Snapshot; outbox?: PendingInput[]; draft: string; submitting: boolean; error?: string;
  lastFrame?: { src: string; at: string };
  attachments: ReturnType<typeof useAttachments>;
  onDraft(text: string): void; onSubmit(): void; stop(): void;
}) {
  const scroll = useRef<HTMLDivElement>(null);
  const recent = (snapshot?.messages ?? []).slice(-12);
  const pending = outbox.filter(item => !snapshot?.messages.some(message => message.commandId === item.command.commandId));
  const task = (snapshot?.tasks ?? []).filter(item => !item.parentId && (['ready', 'running', 'recovering', 'waiting'].includes(item.status) || Date.parse(item.updatedAt) >= Date.parse(share.startedAt))).at(-1);
  const result = (task?.continuation as { result?: { summary?: string } } | null)?.result;
  const taskText = task && (result?.summary ?? task.waitReason ?? (task.status === 'completed' ? undefined : task.goal));
  useEffect(() => { scroll.current?.scrollTo({ top: scroll.current.scrollHeight }); }, [snapshot?.sequence, pending.length, task?.revision, taskText]);
  return <main className="share-companion" data-file-drag={attachments.dragging} {...attachments.drop}>
    <div className="drag-strip" aria-hidden="true" />
    <header className="share-companion-header">
      <span className="share-companion-title"><span className="sharing-dot" data-muted={muted} aria-hidden="true" />{muted ? 'Sharing unavailable' : 'Sharing with Ada'}</span>
      <TextButton className="stop-sharing" onClick={stop}>Stop sharing</TextButton>
    </header>
    <p className="share-companion-source" title={share.name}>{share.name}</p>
    <div className="share-last-frame" role="status">{lastFrame ? <><img src={lastFrame.src} alt="Last image sent to Ada" draggable={false} /><span>Last image sent<time dateTime={lastFrame.at}>{new Date(lastFrame.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time></span></> : <span>Ready. No image sent yet.</span>}</div>
    <div className="share-companion-replies" ref={scroll} aria-label="Conversation" aria-live="polite">
      {taskText && <p className="share-companion-task">{taskText}</p>}
      {recent.map(message => {
        const handling = snapshot?.handling?.find(item => item.commandId === message.commandId);
        return <section className="share-companion-turn" key={message.commandId}>
          <p className="share-owner-message"><span className="share-message-author">You</span>{message.content}<AttachmentChips items={message.attachments} /></p>
          {handling?.consequences.map((item, index) => item.kind === 'reply' || item.kind === 'clarify' || item.kind === 'hold' ?
            <div key={index}><p className="share-ada-message"><span className="share-message-author">Ada</span>{item.kind === 'hold' ? item.question : item.text}</p>{item.kind === 'reply' && item.view && <InteractiveView document={item.view} />}</div> : null)}
          {handling?.status === 'interpreting' && <p className="share-thinking" role="status">Thinking…</p>}
          {handling?.status === 'failed' && <InlineNotice tone="danger">{handling.error}</InlineNotice>}
        </section>;
      })}
      {pending.map(item => <p className="share-owner-message" key={item.command.commandId}><span className="share-message-author">You</span>{item.command.content}<AttachmentChips items={item.command.attachments} /></p>)}
    </div>
    {muted && <InlineNotice>Shared source unavailable.</InlineNotice>}
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    <form className="share-companion-composer" onSubmit={event => { event.preventDefault(); onSubmit(); }}>
      <div className="composer-field"><label className="sr-only" htmlFor="share-input">Message Ada</label>
      <textarea id="share-input" rows={2} value={draft} onPaste={attachments.paste} maxLength={maxTextLength} placeholder="Message Ada…" onChange={event => onDraft(event.target.value)} onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); onSubmit(); }
      }} />
      <AttachmentChips items={attachments.items} onRemove={attachments.remove} />
      {attachments.busy && <span className="attachment-saving" role="status">Saving attachments…</span>}
      </div>
      <IconButton icon="send" variant="primary" label="Send message" type="submit" disabled={(!draft.trim() && !attachments.items.length) || attachments.busy || submitting} />
    </form>
  </main>;
}
