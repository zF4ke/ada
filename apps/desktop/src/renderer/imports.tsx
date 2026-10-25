import { useEffect, useState } from 'react';
import type { SourceImports } from '../../../../packages/protocol/src/imports.ts';
import { InlineNotice, TextButton } from './design-system/components.tsx';

export function Imports({ ready = true, connectionEpoch = 0 }: { ready?: boolean; connectionEpoch?: number }) {
  const [page, setPage] = useState(0), [previous, setPrevious] = useState<number[]>([]);
  const [value, setValue] = useState<SourceImports>(), [error, setError] = useState<string>();
  useEffect(() => {
    let alive = true, timer: ReturnType<typeof setTimeout>;
    setError(undefined); if (!ready) return;
    const read = async () => {
      try { const result = await window.ada.sourceImports(page); if (alive) { setValue(result); setError(undefined); } }
      catch { if (alive) { setValue(undefined); setError('Could not load imports.'); } }
      finally { if (alive) timer = setTimeout(() => void read(), 3000); }
    };
    void read(); return () => { alive = false; clearTimeout(timer); };
  }, [page, ready, connectionEpoch]);
  return <div className="memory-imports">
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {ready && !value && !error && <p role="status">Loading imports…</p>}
    {value && !value.imports.length && <p>No imports yet. Ask Ada to import a file in chat.</p>}
    {value && value.imports.length > 0 && <><p>Original sources retained. Interpretation and search indexing are separate.</p>
      <ul>{value.imports.map(item => <li key={item.id}>
        <span className="import-name">{item.path}</span>
        <span className="import-status">{item.complete ? 'Imported' : 'Partially imported'} / {item.sources.toLocaleString()} sources</span>
        {!item.complete && <progress aria-label={`Import progress for ${item.path}`} value={item.offset} max={Math.max(1, item.bytes)} />}
        {!item.complete && <small>{Math.floor(item.offset / Math.max(1, item.bytes) * 100)}% retained. Check the task for progress or errors.</small>}
      </li>)}</ul></>}
    {(previous.length > 0 || value?.nextCursor != null) && <nav className="memory-pagination" aria-label="Import pages">
      <TextButton disabled={!previous.length} onClick={() => { setPage(previous.at(-1)!); setPrevious(previous.slice(0, -1)); }}>Previous</TextButton>
      <TextButton disabled={value?.nextCursor == null} onClick={() => { setPrevious([...previous, page]); setPage(value!.nextCursor!); }}>Next</TextButton>
    </nav>}
  </div>;
}
