import type { LocalModelDiscovery } from '../../../../packages/protocol/src/models.ts';

export function LocalModelSuggestions({ discovery, busy, select }: { discovery: LocalModelDiscovery; busy: boolean; select(model: string): void }) {
  const choices = discovery.models.map(id => {
    const detail = discovery.details?.find(info => info.id === id);
    return { id, label: `${detail?.name ?? id}${detail?.quantization ? ` ${detail.quantization}` : ''}` };
  });
  const labelCounts = new Map<string, number>();
  for (const { label } of choices) labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
  return <div className="local-model-suggestions">{choices.map(({ id, label }) => <button key={id} type="button" className="text-button"
    title={id} disabled={busy} onClick={() => select(id)}>{label}{(labelCounts.get(label) ?? 0) > 1 ? ` ${id}` : ''}</button>)}</div>;
}
