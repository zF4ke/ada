import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactNode, Ref } from 'react';
import './components.css';
export function TextInput({ className = '', type = 'text', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input type={type} className={`ui-text-input ${className}`} {...props} />;
}

export type IconName = 'apps' | 'keyboard' | 'archive' | 'terminal' | 'edit' | 'image' | 'screen' | 'window' | 'close' | 'send' | 'check' | 'circle' | 'chevron' | 'refresh' | 'key' | 'play' | 'stop' | 'model' | 'history' | 'pause' | 'clock' | 'document' | 'reply' | 'conversation' | 'tasks' | 'costs' | 'connections' | 'group' | 'checkpoint' | 'pin' | 'trash' | 'alert' | 'volume' | 'spark' | 'grid' | 'server' | 'devices' | 'laptop' | 'copy' | 'plus' | 'settings' | 'expand' | 'minimize' | 'arrow' | 'search' | 'puzzle' | 'palette' | 'git-branch' | 'gift' | 'repeat' | 'coin';
export function ViewTitle({ icon, children, id }: { icon: IconName; children: ReactNode; id?: string }) {
  return <h2 className="view-title" id={id}><Icon name={icon} />{children}</h2>;
}
const paths: Record<IconName, string> = {
  apps: 'M4.7 3h3.6a1.7 1.7 0 0 1 1.7 1.7v3.6a1.7 1.7 0 0 1-1.7 1.7h-3.6A1.7 1.7 0 0 1 3 8.3v-3.6A1.7 1.7 0 0 1 4.7 3ZM15.7 3h3.6a1.7 1.7 0 0 1 1.7 1.7v3.6a1.7 1.7 0 0 1-1.7 1.7h-3.6A1.7 1.7 0 0 1 14 8.3v-3.6A1.7 1.7 0 0 1 15.7 3ZM4.7 14h3.6a1.7 1.7 0 0 1 1.7 1.7v3.6a1.7 1.7 0 0 1-1.7 1.7h-3.6A1.7 1.7 0 0 1 3 19.3v-3.6A1.7 1.7 0 0 1 4.7 14ZM15.7 14h3.6a1.7 1.7 0 0 1 1.7 1.7v3.6a1.7 1.7 0 0 1-1.7 1.7h-3.6A1.7 1.7 0 0 1 14 19.3v-3.6A1.7 1.7 0 0 1 15.7 14Z',
  puzzle: 'M4 8h4a3 3 0 1 1 5 0h7v5a3 3 0 1 0 0 5v3h-7a3 3 0 1 0-5 0H4v-7a3 3 0 1 0 0-5V8Z',
  palette: 'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-3.7 1.5 1.5 0 0 1 1-2.8h2A4 4 0 0 0 21 11a9 9 0 0 0-9-8ZM7 10h.01M10 6h.01M15 6h.01M17 10h.01',
  'git-branch': 'M6 6v12M6 12h7a5 5 0 0 0 5-5V6M8 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM8 20a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM20 4a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  keyboard: 'M3 5h18v14H3zM6 8h.01M10 8h.01M14 8h.01M18 8h.01M6 11h.01M10 11h.01M14 11h.01M18 11h.01M7 15h10',
  archive: 'M4 9h16v11H4V9ZM3 4h18v5H3V4ZM9 13h6',
  terminal: 'm4 6 6 6-6 6M13 18h7',
  edit: 'm14 4 6 6M4 20l5-1L21 7l-4-4L5 15l-1 5Z',
  search: 'M10.5 3a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15ZM16 16l5 5',
  server: 'M4 3h16v7H4zM4 14h16v7H4zM7 6.5h.01M7 17.5h.01M11 6.5h6M11 17.5h6',
  devices: 'M2 4h14v11H2zM6 19h6M9 15v4M19 8h3v13h-7v-3',
  laptop: 'M5 4h14v12H5zM2 20h20l-3-4H5l-3 4Z',
  gift: 'M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H8a2.5 2.5 0 1 1 0-5c3 0 4 5 4 5ZM12 7h4a2.5 2.5 0 1 0 0-5c-3 0-4 5-4 5Z',
  repeat: 'm17 2 4 4-4 4M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4M21 13v1a4 4 0 0 1-4 4H3',
  coin: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM15 9.5C14.4 8.5 13.3 8 12 8c-1.7 0-3 .9-3 2s1.3 1.6 3 2 3 .9 3 2-1.3 2-3 2c-1.3 0-2.4-.5-3-1.5M12 6.5V8M12 16v1.5',
  copy: 'M8 8h13v13H8zM16 8V3H3v13h5',
  plus: 'M12 5v14M5 12h14',
  settings: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8ZM9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1 1-3Z',
  expand: 'M9 3H3v6m0-6 6 6M15 3h6v6m0-6-6 6M3 15v6h6m-6 0 6-6M21 15v6h-6m6 0-6-6',
  minimize: 'M5 12h14',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  image: 'M3 3h18v18H3V3ZM3 16l5-5 4 4 3-3 6 6M9 7h.01',
  screen: 'M3 4h18v13H3V4ZM8 21h8M12 17v4',
  window: 'M3 4h18v16H3V4ZM3 9h18M6 6.5h.01M9 6.5h.01',
  trash: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7',
  checkpoint: 'M12 3 4 6v6c0 4 4 7 8 9 4-2 8-5 8-9V6l-8-3Zm-4 9 3 3 5-6',
  pin: 'M8 3h8l-1 6 3 3v2H6v-2l3-3-1-6ZM12 14v7',
  alert: 'M12 3 2 21h20L12 3ZM12 9v5M12 18h.01',
  volume: 'M11 4 6 8H3v8h3l5 4V4ZM15 8a6 6 0 0 1 0 8M18 4a11 11 0 0 1 0 16',
  spark: 'm12 2 1.8 7.2L21 11l-7.2 1.8L12 20l-1.8-7.2L3 11l7.2-1.8L12 2ZM19 18l.5 1.5L21 20l-1.5.5L19 22l-.5-1.5L17 20l1.5-.5L19 18Z',
  grid: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  connections: 'M8 7h8M8 17h8M6 9v6m12-6v6M8 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM20 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM8 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM20 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  group: 'M3 7h7l2-3h9v15H3V7ZM7 11h10M7 15h6',
  conversation: 'M5 4h14v12H9l-4 4V4Z',
  tasks: 'm3 6 2 2 3-4M11 6h10M3 13h5M11 13h10M3 20h5M11 20h10',
  costs: 'M4 20h16M6 16v-5M12 16V4M18 16V8',
  close: 'm7 7 10 10M17 7 7 17',
  send: 'M12 19V5m-6 6 6-6 6 6',
  check: 'm5 12 4 4L19 6',
  circle: 'M12 4a8 8 0 1 1 0 16 8 8 0 0 1 0-16Z',
  chevron: 'm7 10 5 5 5-5',
  refresh: 'M20 7v5h-5M4 17v-5h5M6.1 6.1a8.3 8.3 0 0 1 13.7 5.1M4.2 12.8a8.3 8.3 0 0 0 13.7 5.1',
  key: 'M14 9a5 5 0 1 1 2 4L9 20H5v-4l7-7h2M18 6h.01',
  play: 'm8 5 11 7-11 7V5Z',
  stop: 'M6 6h12v12H6z',
  model: 'm12 3 9 5v8l-9 5-9-5V8l9-5ZM3 8l9 5 9-5M12 13v8',
  history: 'M3 4v5h5M3.4 9a9 9 0 1 1 0 6M12 7v5l3 2',
  pause: 'M8 5v14M16 5v14',
  clock: 'M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  document: 'M14 3H6v18h12V7l-4-4ZM14 3v5h4M9 12h6M9 16h6',
  reply: 'm9 5-6 6 6 6M3 11h10a7 7 0 0 1 7 7v2',
};

/** All icons share a box and stroke; font metrics never position a control. */
export function Icon({ name, className = '' }: { name: IconName; className?: string }) {
  return <svg className={`ui-icon ${className}`} viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>;
}

export function Spinner({ label, className = '' }: { label?: string; className?: string }) {
  return <span className={`ui-spinner ${className}`} role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true}><svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" opacity=".22" /><path d="M12 4a8 8 0 0 1 8 8" /></svg></span>;
}
export function LoadingStatus({ children }: { children: React.ReactNode }) {
  return <div className="ui-loading-status" role="status"><Spinner /><span>{children}</span></div>;
}

export function EmptyState({ icon, title, children, action }: { icon: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-state-symbol"><Icon name={icon} /></span><h3>{title}</h3>{children && <p>{children}</p>}{action && <div className="empty-state-action">{action}</div>}</div>;
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> & {
  ref?: Ref<HTMLButtonElement>;
  label: string;
  icon: IconName;
  variant?: 'quiet' | 'primary';
};
export function IconButton({ label, icon, variant = 'quiet', className = '', type = 'button', ...props }: IconButtonProps) {
  return <button {...props} type={type} className={`icon-button ${variant === 'primary' ? 'icon-button-primary' : ''} ${className}`} aria-label={label} title={label}>
    <Icon name={icon} />
  </button>;
}

export function TextButton({ icon, children, className = '', type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon?: IconName }) {
  return <button {...props} type={type} className={`text-button ${className}`} onClick={event => {
    event.currentTarget.style.setProperty('--pending-width', `${event.currentTarget.offsetWidth}px`);
    props.onClick?.(event);
  }}>{icon && <Icon name={icon} />}{children}</button>;
}

/** Secondary receipt/status content is aligned separately from readable text. */
export function MessageRow({ children, metadata, pending = false, onDismiss, onInspect, onRestore }: { children: ReactNode; metadata: ReactNode; pending?: boolean; onDismiss?(): void; onInspect?(): void; onRestore?(): void }) {
  return <li className={`message ${pending ? 'pending' : ''}`}><p>{children}</p><div className="message-aside"><span className="receipt">{metadata}</span>
    {(onInspect || onDismiss || onRestore) && <span className="message-actions">
      {onInspect && <IconButton icon="document" label="Inspect saved source" onClick={onInspect} />}
      {onDismiss && <IconButton icon="archive" label="Dismiss saved input" onClick={onDismiss} />}
      {onRestore && <IconButton icon="history" label="Restore to conversation" onClick={onRestore} />}
    </span>}
  </div></li>;
}

export function InlineNotice({ children, tone = 'warning', className = '', ...props }: HTMLAttributes<HTMLDivElement> & { tone?: 'warning' | 'danger' }) {
  return <div {...props} className={`inline-notice inline-notice-${tone} ${className}`} role={tone === 'danger' ? 'alert' : 'status'}><span className="notice-symbol" aria-hidden="true"><Icon name="alert" /></span><div className="notice-body">{children}</div></div>;
}
