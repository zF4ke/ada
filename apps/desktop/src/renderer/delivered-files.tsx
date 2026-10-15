import { useEffect, useState } from 'react';
import type { DeliveredArtifact } from '../../../../packages/protocol/src/artifacts.ts';
import { Markdown } from './markdown.tsx';
import { artifactText, markdownFile, markdownPreviewPolicy } from './markdown-links.ts';

export function DeliveredFile({ taskId, file }: { taskId: string; file: { path: string; hash: string; bytes: number } }) {
  const [artifact, setArtifact] = useState<DeliveredArtifact>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let alive = true;
    setArtifact(undefined); setError(false);
    void window.ada.readDeliveredFile(taskId, file.path).then(value => {
      if (value.hash !== file.hash || value.bytes !== file.bytes) throw new Error('The delivered file changed.');
      if (alive) setArtifact(value);
    }).catch(() => { if (alive) setError(true); });
    return () => { alive = false; };
  }, [taskId, file.path, file.hash, file.bytes]);
  const name = file.path.split(/[\\/]/).at(-1) || file.path;
  const text = artifact && markdownFile(file.path) ? artifactText(artifact) : undefined;
  return <div className="delivered-file">
    {text !== undefined && <Markdown text={text.slice(0, markdownPreviewPolicy.maximumCharacters)} current={{ taskId, path: file.path }} files={artifact?.files?.map(item => ({ taskId, path: item.path }))} />}
    {text !== undefined && text.length > markdownPreviewPolicy.maximumCharacters && <span>Preview ends here. Save a copy to read the full file.</span>}
    {artifact?.mediaType.startsWith('image/') && <img src={`data:${artifact.mediaType};base64,${artifact.base64}`} alt={name} draggable={false} onError={() => setError(true)} />}
    <button type="button" className="text-button" onClick={() => {
      void window.ada.openArtifact(taskId, file.path).catch(() => setError(true));
    }}>Open {name}</button>
    {error && <span role="alert">This delivered file is unavailable or has changed.</span>}
  </div>;
}
