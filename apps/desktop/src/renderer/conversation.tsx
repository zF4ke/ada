import { Fragment, useState } from 'react';
import type { Snapshot } from '../../../../packages/protocol/src/index.ts';
import { Icon, MessageRow } from './design-system/components.tsx';
import './conversation.css';

function HandlingError({ id, message }: { id: string; message?: string }) {
  const [retrying, setRetrying] = useState(false), [error, setError] = useState<string>();
  async function retry() {
    setRetrying(true); setError(undefined);
    try { await window.ada.retryInput(id); }
    catch { setError('Could not retry. Check the connection and try again.'); }
    finally { setRetrying(false); }
  }
  return <li className="handling-error" role="status"><span>{message}{error && <small>{error}</small>}</span><button disabled={retrying} onClick={() => void retry()}>Retry</button></li>;
}

export function Conversation({ snapshot, dismissed, onDismiss, onInspect, history = false, onRestore }: { snapshot: Snapshot; dismissed: Set<string>; onDismiss?(id: string): void; onInspect(id: string): void; history?: boolean; onRestore?(id: string): void }) {
  return <>{snapshot.messages.filter(message => dismissed.has(message.commandId) === history).map(message => {
    const handling = snapshot.handling?.find(item => item.commandId === message.commandId);
    return <Fragment key={message.commandId}>
      <MessageRow onDismiss={!history && onDismiss ? () => onDismiss(message.commandId) : undefined} onRestore={history && onRestore ? () => onRestore(message.commandId) : undefined} onInspect={() => onInspect(message.commandId)} metadata={<>
        <span className="sr-only">Saved</span><Icon name="check" />
        <time dateTime={message.receivedAt}>{new Date(message.receivedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
        {handling?.status === 'interpreting' && <span className="interpreting" role="status" aria-label="Ada is reading this message"><Icon name="clock" /></span>}
      </>}>{message.content}</MessageRow>
      {handling?.consequences.map((item, index) => (item.kind === 'reply' || item.kind === 'clarify' || item.kind === 'hold') &&
        <li className="ada-response" key={index}><span className="response-author">Ada</span><p>{item.kind === 'hold' ? item.question : item.text}</p></li>)}
      {!history && handling?.status === 'failed' && <HandlingError id={message.commandId} message={handling.error} />}
    </Fragment>;
  })}</>;
}
