import { useEffect, useState } from 'react';
import type { DeliveredArtifact } from '../../../../packages/protocol/src/artifacts.ts';
import { IconButton, InlineNotice, TextButton } from './design-system/components.tsx';
import './pinned.css';
import { Markdown } from './markdown.tsx';
import { artifactText, markdownFile, markdownPreviewPolicy } from './markdown-links.ts';
declare global { interface Window { adaArtifact: {
  read(): Promise<DeliveredArtifact>; close(): Promise<void>; save(): Promise<boolean>; setAlwaysOnTop(value: boolean): Promise<void>; subscribe(listener: () => void): () => void;
  openRelated(path: string): Promise<void>; openExternalLink(url: string): Promise<void>;
} } }

export function ArtifactWindow() {
  const [artifact, setArtifact] = useState<DeliveredArtifact>(), [error, setError] = useState<string>(), [top, setTop] = useState(false), [refresh, setRefresh] = useState(0), [saving, setSaving] = useState(false), [saved, setSaved] = useState(false);
  useEffect(() => {
    let alive = true, request = 0;
    const read = () => { const version = ++request; void window.adaArtifact.read().then(value => { if (alive && version === request) { setArtifact(value); setError(undefined); } })
      .catch(() => { if (alive && version === request) { setArtifact(undefined); setError('This delivered file is unavailable or has changed.'); } }); };
    const unsubscribe = window.adaArtifact.subscribe(read); read();
    return () => { alive = false; unsubscribe(); };
  }, [refresh]);
  const text = artifact ? artifactText(artifact) : undefined;
  return <main className="workspace pinned-workspace">
    <header className="pinned-header"><h1>{artifact?.path.split(/[\\/]/).at(-1) ?? 'File'}</h1><div className="pinned-controls">
      <IconButton icon="refresh" label="Refresh file" onClick={() => setRefresh(value => value + 1)} />
      <IconButton icon="pin" label="Keep on top" aria-pressed={top} onClick={() => { void window.adaArtifact.setAlwaysOnTop(!top).then(() => setTop(!top)).catch(() => setError('Could not change the window setting.')); }} />
      <IconButton icon="close" label="Close file window" onClick={() => void window.adaArtifact.close()} />
    </div></header>
    <div className="pinned-scroll artifact-content">
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      {!artifact && !error && <p role="status">Opening file…</p>}
      {text !== undefined && <>{artifact && markdownFile(artifact.path) ? <Markdown text={text.slice(0, markdownPreviewPolicy.maximumCharacters)} current={artifact} files={artifact.files?.map(file => ({ taskId: artifact.taskId, path: file.path }))}
        openFile={file => window.adaArtifact.openRelated(file.path)} openExternal={url => window.adaArtifact.openExternalLink(url)} /> : <pre>{text.slice(0, markdownPreviewPolicy.maximumCharacters)}</pre>}{text.length > markdownPreviewPolicy.maximumCharacters && <p className="artifact-caption">Preview ends here. Save a copy to read the full file.</p>}</>}
      {artifact?.mediaType.startsWith('image/') && <img className="artifact-image" src={`data:${artifact.mediaType};base64,${artifact.base64}`} alt={`Delivered file: ${artifact.path}`} />}
      {artifact && text === undefined && !artifact.mediaType.startsWith('image/') && <p>Save a copy to open this file in your preferred app.</p>}
    </div>
    {artifact && <footer className="artifact-footer"><span className="artifact-caption">{saved ? 'Copy saved' : artifact.bytes < 1024 ? `${artifact.bytes} B` : `${(artifact.bytes / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB`}</span>
      <TextButton icon="document" disabled={saving} onClick={() => { setSaving(true); void window.adaArtifact.save().then(setSaved).catch(() => setError('Could not save the file.')).finally(() => setSaving(false)); }}>{saving ? 'Saving…' : 'Save a copy'}</TextButton>
    </footer>}
  </main>;
}
