import { Fragment, useState } from 'react';
import type { Snapshot } from '../../../../packages/protocol/src/index.ts';
import { Icon, MessageRow } from './design-system/components.tsx';
import './conversation.css';

export function Conversation({ snapshot, dismissed, onDismiss }: { snapshot: Snapshot; dismissed: Set<string>; onDismiss(id: string): void }) {
  const [retrying, setRetrying] = useState<string>(), [error, setError] = useState<string>();
  async function retry(id: string) {
    setRetrying(id); setError(undefined);
    try { await window.ada.retryInput(id); }
    catch { setError('Could not retry. Check the connection and try again.'); }
    finally { setRetrying(undefined); }
  }
  return <>{snapshot.messages.filter(message => !dismissed.has(message.commandId)).map(message => {
    const handling = snapshot.handling?.find(item => item.commandId === message.commandId);
    return <Fragment key={message.commandId}>
      <MessageRow onDismiss={() => onDismiss(message.commandId)} metadata={<>
        <span className="sr-only">Saved</span><Icon name="check" />
        <time dateTime={message.receivedAt}>{new Date(message.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
        {handling?.status === 'interpreting' && <span className="interpreting" role="status" aria-label="Ada is reading this message"><Icon name="clock" /></span>}
      </>}>{message.content}</MessageRow>
      {handling?.consequences.map((item, index) => (item.kind === 'reply' || item.kind === 'clarify' || item.kind === 'hold') &&
        <li className="ada-response" key={index}><span className="response-author">Ada</span><p>{item.kind === 'hold' ? item.question : item.text}</p></li>)}
      {handling?.status === 'failed' && <li className="handling-error" role="status"><span>{error ?? handling.error}</span>
        <button disabled={retrying === message.commandId} onClick={() => void retry(message.commandId)}>Retry</button></li>}
    </Fragment>;
  })}</>;
}
