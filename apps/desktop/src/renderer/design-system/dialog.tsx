import { useEffect, useId, useRef, type ReactNode } from 'react';
import { IconButton } from './components.tsx';
import './dialog.css';

/** Native modality keeps focus and keyboard input within the active dialog. */
export function Dialog({ title, children, onClose }: { title: string; children: ReactNode; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null), heading = useId();
  useEffect(() => {
    const element = dialog.current!, previous = document.activeElement;
    element.showModal();
    return () => { element.close(); if (previous instanceof HTMLElement && previous.isConnected) previous.focus(); };
  }, []);
  return <dialog ref={dialog} className="app-dialog" aria-labelledby={heading} onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }} onCancel={event => { event.preventDefault(); event.stopPropagation(); onClose(); }}>
    <header><h2 id={heading}>{title}</h2><IconButton icon="close" label={`Close ${title.toLowerCase()}`} onClick={onClose} /></header>
    {children}
  </dialog>;
}
