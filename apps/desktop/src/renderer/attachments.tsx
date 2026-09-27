import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { maxAttachments, maxAttachmentBytes, type Attachment } from '../../../../packages/protocol/src/attachments.ts';
import { Icon } from './design-system/components.tsx';
import './attachments.css';

export function useAttachments(report: (message: string) => void) {
  const [items, setItems] = useState<Attachment[]>([]), [busy, setBusy] = useState(false), [dragging, setDragging] = useState(false);
  const current = useRef<Attachment[]>([]), initialized = useRef(false), tail = useRef(Promise.resolve()), depth = useRef(0);
  function initialize(value: Attachment[]) { if (!initialized.current) { initialized.current = true; current.current = value; setItems(value); } }
  function enqueue(operation: () => Promise<void>) {
    setBusy(true);
    const pending = tail.current.then(operation).catch(error => report(error instanceof Error ? error.message : 'Could not attach this file.'));
    tail.current = pending;
    void pending.finally(() => { if (tail.current === pending) setBusy(false); });
  }
  async function save(value: Attachment[]) {
    await window.ada.saveAttachments(value); current.current = value; setItems(value);
  }
  function add(files: File[]) {
    enqueue(async () => {
      if (current.current.length + files.length > maxAttachments) throw new Error('Attach up to 20 files per message.');
      if (files.some(file => file.size > maxAttachmentBytes)) throw new Error('Choose files up to 20 MB each.');
      for (const file of files) {
        const path = window.ada.filePath(file);
        const item = await window.ada.attach({ name: file.name || 'Pasted image.png', ...(path ? { path } : { data: new Uint8Array(await file.arrayBuffer()) }) });
        await save([...current.current, item]);
      }
    });
  }
  function paste(event: ClipboardEvent) {
    const files = [...event.clipboardData.files];
    if (files.length) { event.preventDefault(); add(files); return; }
    if (event.clipboardData.getData('text/plain')) return;
    enqueue(async () => {
      const files = await window.ada.pasteFiles();
      if (current.current.length + files.length > maxAttachments) throw new Error('Attach up to 20 files per message.');
      if (files.length) await save([...current.current, ...files]);
    });
  }
  const drop = {
    onDragEnter(event: DragEvent) { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); depth.current++; setDragging(true); } },
    onDragOver(event: DragEvent) { if (event.dataTransfer.types.includes('Files')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } },
    onDragLeave() { depth.current = Math.max(0, depth.current - 1); if (!depth.current) setDragging(false); },
    onDrop(event: DragEvent) { event.preventDefault(); depth.current = 0; setDragging(false); if (event.dataTransfer.files.length) add([...event.dataTransfer.files]); },
  };
  return { items, busy, dragging, initialize, paste, drop,
    remove(id: string) { enqueue(() => save(current.current.filter(item => item.id !== id))); },
    sent(ids: Set<string>) { current.current = current.current.filter(item => !ids.has(item.id)); setItems(current.current); },
  };
}

function AttachmentChip({ item, onRemove, onPreview }: { item: Attachment; onRemove?(id: string): void; onPreview(item: Attachment, image: string | null): void }) {
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    if (item.mediaType.startsWith('image/')) void window.ada.attachmentPreview(item).then(value => { if (alive) setPreview(value); }).catch(() => {});
    return () => { alive = false; };
  }, [item.id]);
  return <span className={`attachment-chip ${preview ? 'attachment-image' : ''}`} onMouseEnter={() => onPreview(item, preview)}>
    {preview && <img className="attachment-backdrop" src={preview} alt="" />}
    <button type="button" className="attachment-name" aria-label={`${item.name}, ${Math.max(1, Math.round(item.bytes / 1024))} KB${preview ? ', preview' : ''}`}
      onFocus={() => onPreview(item, preview)} onClick={() => onPreview(item, preview)}>
      <Icon name={preview ? 'image' : 'document'} /><span>{item.name}</span>
    </button>
    {onRemove && <button type="button" className="attachment-remove" aria-label={`Remove ${item.name}`} onClick={() => onRemove(item.id)}><Icon name="close" /></button>}
  </span>;
}

export function AttachmentChips({ items = [], onRemove }: { items?: Attachment[]; onRemove?(id: string): void }) {
  const [preview, setPreview] = useState<{ item: Attachment; image: string } | null>(null);
  const leave = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(leave.current), []);
  const visible = preview && items.some(item => item.id === preview.item.id) ? preview : null;
  if (!items.length) return null;
  return <span className="attachment-region" onMouseEnter={() => clearTimeout(leave.current)}
    onMouseLeave={() => { leave.current = setTimeout(() => setPreview(null), 120); }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setPreview(null); }}
    onKeyDown={event => { if (event.key === 'Escape' && preview) { event.preventDefault(); event.stopPropagation(); setPreview(null); } }}>
    <span className="attachment-chips" aria-label="Attachments">{items.map(item => <AttachmentChip key={item.id} item={item} onRemove={onRemove}
      onPreview={(item, image) => { clearTimeout(leave.current); setPreview(image ? { item, image } : null); }} />)}</span>
    {visible && <span className="attachment-preview"><img src={visible.image} alt={visible.item.name} /><span>{visible.item.name}</span></span>}
  </span>;
}
