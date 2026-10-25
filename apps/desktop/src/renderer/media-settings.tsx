import { useEffect, useState } from 'react';
import type { MediaSettings as Settings, MediaSettingsInput, MediaState } from '../../../../packages/protocol/src/media.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import './media-settings.css';
import { Dialog } from './design-system/dialog.tsx';

export function MediaSettings({ connection }: { connection: (input?: MediaSettingsInput) => Promise<MediaState> }) {
  const [state, setState] = useState<MediaState>(), [draft, setDraft] = useState<Settings>(), [key, setKey] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  useEffect(() => { let alive = true; void connection().then(value => { if (alive) { setState(value); setDraft(value.settings); } }).catch(() => { if (alive) setError('Images and voice settings are unavailable.'); }); return () => { alive = false; }; }, [connection]);
  async function save() {
    if (!draft) return; setBusy(true); setError('');
    try { const value = await connection({ settings: draft, ...(key ? { apiKey: key } : {}) }); setState(value); setDraft(value.settings); setKey(''); setEditing(false); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Media settings could not be saved.'); }
    finally { setBusy(false); }
  }
  const fields: { name: 'endpoint' | 'imageModel' | 'transcriptionModel' | 'speechModel' | 'voice'; label: string; placeholder?: string }[] = [
    { name: 'endpoint', label: 'API base URL', placeholder: 'https://api.openai.com/v1' }, { name: 'imageModel', label: 'Image model' },
    { name: 'transcriptionModel', label: 'Transcription model' }, { name: 'speechModel', label: 'Speech model' }, { name: 'voice', label: 'Voice' },
  ];
  return <section className="provider-connection media-settings" aria-label="Images and voice">
    <div className="provider-heading"><h4 className="settings-section-title"><Icon name="image" />Images and voice</h4><span role="status">{state?.availability === 'configured' ? 'Configured' : state ? 'Not configured' : error ? 'Unavailable' : 'Loading'}</span></div>
    <TextButton disabled={!draft} onClick={() => setEditing(true)}>Configure images and voice</TextButton>
    {editing && draft && <Dialog title="Images and voice" closeDisabled={busy} onClose={() => setEditing(false)}><form className="media-settings-form" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label className="media-enabled"><input type="checkbox" role="switch" className="ui-switch" checked={draft.enabled} disabled={busy} onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />Enable images and voice</label>
      <p className="setting-detail">Uses this API account. Requests may incur charges. Leave a model blank to disable that capability.</p>
      {fields.map(field => <label key={field.name} htmlFor={`media-${field.name}`}>{field.label}<input id={`media-${field.name}`} value={draft[field.name]} disabled={busy} autoComplete="off" spellCheck={false} placeholder={field.placeholder} onChange={event => setDraft({ ...draft, [field.name]: event.target.value })} /></label>)}
      <label htmlFor="media-key">API key<input id="media-key" type="password" autoComplete="off" value={key} disabled={busy} placeholder={state?.keyConfigured ? 'Key configured, leave blank to keep' : 'API key'} onChange={event => setKey(event.target.value)} /></label>
      <TextButton type="submit" disabled={busy} aria-busy={busy}>{busy ? 'Saving' : 'Save'}</TextButton>
      {(error || state?.error) && <InlineNotice tone="warning">{error || state?.error}</InlineNotice>}
    </form></Dialog>}
    {!editing && (error || state?.error) && <InlineNotice tone="warning">{error || state?.error}</InlineNotice>}
  </section>;
}
