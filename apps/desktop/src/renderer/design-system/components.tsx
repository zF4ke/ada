import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';
import './components.css';

export type IconName = 'close' | 'send' | 'check';
const paths: Record<IconName, string> = {
  close: 'm7 7 10 10M17 7 7 17',
  send: 'M12 19V5m-6 6 6-6 6 6',
  check: 'm5 12 4 4L19 6',
};

/** All icons share a box and stroke; font metrics never position a control. */
export function Icon({ name, className = '' }: { name: IconName; className?: string }) {
  return <svg className={`ui-icon ${className}`} viewBox="0 0 24 24" aria-hidden="true"><path d={paths[name]} /></svg>;
}

type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'aria-label'> & {
  label: string;
  icon: IconName;
  variant?: 'quiet' | 'primary';
};
export function IconButton({ label, icon, variant = 'quiet', className = '', type = 'button', ...props }: IconButtonProps) {
  return <button {...props} type={type} className={`icon-button ${variant === 'primary' ? 'icon-button-primary' : ''} ${className}`} aria-label={label} title={label}>
    <Icon name={icon} />
  </button>;
}

/** Secondary receipt/status content is aligned separately from readable text. */
export function MessageRow({ children, metadata, pending = false }: { children: ReactNode; metadata: ReactNode; pending?: boolean }) {
  return <li className={`message ${pending ? 'pending' : ''}`}><p>{children}</p><span className="receipt">{metadata}</span></li>;
}

export function InlineNotice({ children, tone = 'warning', className = '', ...props }: HTMLAttributes<HTMLDivElement> & { tone?: 'warning' | 'danger' }) {
  return <div {...props} className={`inline-notice inline-notice-${tone} ${className}`} role={tone === 'danger' ? 'alert' : 'status'}>{children}</div>;
}
