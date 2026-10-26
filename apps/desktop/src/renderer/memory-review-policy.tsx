import { useState } from 'react';
import type { MemoryReviewPolicy, MemoryReviews } from '../../../../packages/protocol/src/memory-reviews.ts';
import { InlineNotice, TextButton } from './design-system/components.tsx';
import { Dialog } from './design-system/dialog.tsx';
import './memory-review-policy.css';

const fields = [
  { key: 'minimumIntervalSeconds', label: 'Between batches (seconds)', minimum: 30, maximum: 86400 },
  { key: 'idleSeconds', label: 'After your last message (seconds)', minimum: 0, maximum: 3600 },
  { key: 'revisitIntervalSeconds', label: 'Revisit retained evidence (hours)', minimum: 1, maximum: 168, factor: 3600 },
  { key: 'maxTriggers', label: 'Records per batch', minimum: 1, maximum: 20 },
  { key: 'maxModelCalls', label: 'Model calls per batch', minimum: 1, maximum: 80 },
] as const;

export function MemoryReviewPolicySettings({ policy, saved }: { policy: MemoryReviewPolicy; saved(value: MemoryReviews): void }) {
  const [draft, setDraft] = useState(policy), [saving, setSaving] = useState(false), [error, setError] = useState<string>();
  const [editing, setEditing] = useState(false);
  return <section className="memory-review-policy"><TextButton icon="settings" onClick={() => setEditing(true)}>Review cadence and limits</TextButton>
    {editing && <Dialog title="Review cadence and limits" onClose={() => setEditing(false)}><form className="memory-review-policy-form" onSubmit={event => {
      event.preventDefault(); setSaving(true); setError(undefined);
      void window.ada.configureMemoryReviews({ policy: draft }).then(saved).catch(() => setError('Could not save review settings. Your changes are still here.')).finally(() => setSaving(false));
    }}>
      <div className="memory-review-policy-body"><div className="memory-review-policy-fields">{fields.map(field => {
        const factor = 'factor' in field ? field.factor : 1;
        return <label className="memory-search" key={field.key}><span>{field.label}</span><input type="number" required min={field.minimum} max={field.maximum} step={1}
          value={draft[field.key] / factor} onChange={event => setDraft(value => ({ ...value, [field.key]: Number(event.target.value) * factor }))} /></label>;
      })}</div>
      <p className="revision-note">Calls include retries and context preparation. Changing these limits does not switch models. Continue a blocked review explicitly.</p></div>
      <TextButton type="submit" disabled={saving}>{saving ? 'Saving...' : 'Save review settings'}</TextButton>
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    </form></Dialog>}
  </section>;
}
