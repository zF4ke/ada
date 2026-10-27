import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { IconButton } from './components.tsx';
import './dialog.css';

/** Native modality keeps focus and keyboard input within the active dialog. */
export function Dialog({ title, children, onClose, closeDisabled = false, size = 'standard' }: { title: string; children: ReactNode; onClose(): void; closeDisabled?: boolean; size?: 'standard' | 'wide' }) {
  const dialog = useRef<HTMLDialogElement>(null), heading = useId();
  const [closing, setClosing] = useState(false), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const close = useRef(onClose); close.current = onClose;
  function requestClose() {
    if (closeDisabled || timer.current || closing) return;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || dialog.current?.querySelector('.task-thread')) { close.current(); return; }
    setClosing(true); timer.current = setTimeout(() => close.current(), 110);
  }
  useEffect(() => {
    const element = dialog.current!, previous = document.activeElement;
    const unsubscribe = window.ada.onNavigation(() => close.current());
    element.showModal();
    return () => { clearTimeout(timer.current); unsubscribe(); element.close(); if (previous instanceof HTMLElement && previous.isConnected && !previous.closest('[hidden]')) previous.focus(); };
  }, []);
  return <dialog ref={dialog} className="app-dialog" data-size={size} data-closing={closing || undefined} aria-labelledby={heading} onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }} onCancel={event => { event.preventDefault(); event.stopPropagation(); requestClose(); }}>
    <header><h2 id={heading}>{title}</h2><IconButton icon="close" label={`Close ${title.toLowerCase()}`} disabled={closing || closeDisabled} onClick={requestClose} /></header>
    {children}
  </dialog>;
}
