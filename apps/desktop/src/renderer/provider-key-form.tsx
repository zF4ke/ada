import { useId, useState, type ReactNode } from 'react';
import { Icon } from './design-system/components.tsx';

export function ProviderKeyForm({ provider, configured, busy, allowed = true, action, save, children }: {
  provider: string; configured: boolean; busy: boolean; allowed?: boolean; children?: ReactNode;
  action(work: () => Promise<void>): Promise<void>; save(key: string): Promise<void>;
}) {
  const input = useId(), [key, setKey] = useState(''), [saving, setSaving] = useState(false);
  return <form className="provider-key-form" onSubmit={event => { event.preventDefault(); if (busy || saving || !key.trim() || !allowed) return; setSaving(true); void action(async () => { try { await save(key); setKey(''); } finally { setSaving(false); } }); }}>
    <label htmlFor={input}>API key</label>
    <div className="provider-key-entry"><input id={input} aria-label={`${provider} API key`} type="password" disabled={busy} autoComplete="off" value={key} onChange={event => setKey(event.target.value)} placeholder={configured ? 'Replace saved key' : 'API key'} />
      <button className="text-button" type="submit" aria-busy={saving} disabled={busy || !key.trim() || !allowed}><Icon name={saving ? 'refresh' : 'key'} />{saving ? 'Saving...' : configured ? 'Update key' : 'Connect'}</button></div>
    {children}
  </form>;
}
