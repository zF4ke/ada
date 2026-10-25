import { useEffect, useState } from 'react';
import type { PluginUpdateReview, UpdateSettings, UpdateState } from '../../../../packages/protocol/src/updates.ts';
import { Icon, InlineNotice, Spinner, TextButton } from './design-system/components.tsx';
import { Dialog } from './design-system/dialog.tsx';
import { Markdown } from './markdown.tsx';
import './recovery-updates.css';

export function RecoveryUpdates() {
  const [state, setState] = useState<UpdateState>(), [error, setError] = useState<string>(), [busy, setBusy] = useState<string>();
  const [review, setReview] = useState<PluginUpdateReview>(), [notes, setNotes] = useState(false), [notice, setNotice] = useState<string>();
  useEffect(() => {
    if (!window.ada.updates) return;
    let alive = true;
    const receive = (next: UpdateState) => { if (alive) setState(current => !current || next.revision >= current.revision ? next : current); };
    const stop = window.ada.onUpdates(receive);
    void window.ada.updates().then(receive).catch(() => { if (alive) setError('Could not read update status.'); });
    return () => { alive = false; stop(); };
  }, []);
  async function run(id: string, action: () => Promise<unknown>) {
    if (busy) return; setBusy(id); setError(undefined); setNotice(undefined);
    try { await action(); } catch (failure) { if (id !== 'ada-download') setError(failure instanceof Error ? failure.message : 'The update could not finish.'); } finally { setBusy(undefined); }
  }
  const configure = (settings: UpdateSettings) => void run('settings', () => window.ada.configureUpdates(settings));
  if (!state && !error) return null;
  const pending = Boolean(busy || state?.activity), downloading = state?.activity?.kind === 'ada-download';
  return <section className="recovery-updates" aria-label="Updates">
    <div className="recovery-heading"><h2><Icon name="refresh" />Updates</h2><TextButton icon="refresh" disabled={pending || state?.checking} onClick={() => void run('check', () => window.ada.checkUpdates())}>{state?.checking ? 'Checking…' : 'Check now'}</TextButton></div>
    {state && <>
      <div className="update-preferences"><label><input className="ui-switch" role="switch" type="checkbox" checked={state.settings.automatic} disabled={pending} onChange={event => configure({ ...state.settings, automatic: event.target.checked })} />Check automatically</label><label><input className="ui-switch" role="switch" type="checkbox" checked={state.settings.experimental} disabled={pending} onChange={event => configure({ ...state.settings, experimental: event.target.checked })} />Include experimental releases</label></div>
      <p className="update-description">Checks run quietly. You choose when to download and apply updates.</p>
      <div className="update-row"><div><h3>Ada on this PC</h3><p>{state.currentVersion}{state.ada ? ` → ${state.ada.version}${state.ada.experimental ? ' experimental' : ''}` : ''}</p></div><div className="update-actions">{state.ada && <><TextButton disabled={pending} onClick={() => setNotes(true)}>Release notes</TextButton>{state.download?.ready && state.download.version === state.ada.version ? <TextButton icon="window" disabled={pending} onClick={() => void run('ada-open', () => window.ada.openAdaUpdate())}>Review in Setup</TextButton> : <TextButton icon="arrow" disabled={pending} onClick={() => void run('ada-download', () => window.ada.downloadAdaUpdate())}>{downloading ? 'Downloading…' : 'Download update'}</TextButton>}</>}</div></div>
      {state.download && <div className="update-download" role="status">{downloading ? <><progress value={state.download.bytes} max={state.download.total} aria-label="Ada update download" /><span>{Math.round(state.download.bytes / state.download.total * 100)}%</span><TextButton onClick={() => void window.ada.cancelAdaUpdate().catch(() => setError('Could not cancel the download.'))}>Cancel download</TextButton></> : state.download.ready ? <span>Installer verified. Review your components and retained changes in Setup.</span> : state.download.error ? <InlineNotice tone="warning">{state.download.error}</InlineNotice> : null}</div>}
      {state.plugins.map(item => {
        const downloaded = state.pluginReview?.update.hostId === item.hostId && state.pluginReview.update.current.id === item.current.id && state.pluginReview.reference.version === item.version ? state.pluginReview : undefined;
        return <div className="update-row" key={item.id}><div><h3>{item.name}</h3><p>{item.current.version} → {item.version} / {item.host === 'desktop' ? 'This PC' : item.local ? 'Local server' : 'Connected server'}</p></div><TextButton disabled={pending} icon="puzzle" onClick={() => downloaded ? setReview(downloaded) : void run(item.id, async () => setReview(await window.ada.preparePluginUpdate(item.id)))}>{state.activity?.kind === 'plugin-download' && state.activity.id === item.id ? <><Spinner />Downloading…</> : downloaded ? 'Review downloaded update' : 'Download and review'}</TextButton></div>;
      })}
      {state.activity?.kind === 'plugin-apply' && <p className="update-description" role="status"><Spinner />Updating plugin…</p>}
      {!state.checking && !state.ada && !state.plugins.length && state.checkedAt && !state.errors.length && <p className="update-description">No newer versions found.</p>}
      {state.errors.map(message => <InlineNotice key={message} tone="warning">{message}</InlineNotice>)}
      {!state.checkedAt && !state.checking && <p className="update-description">Choose Check now to look for available versions.</p>}
    </>}
    {error && <InlineNotice tone="warning">{error}</InlineNotice>}{notice && <p className="update-description" role="status">{notice}</p>}
    {notes && state?.ada && <Dialog title={`Ada ${state.ada.version}`} onClose={() => setNotes(false)}><div className="update-dialog"><Markdown text={state.ada.notes || 'No release notes were supplied.'} /><TextButton onClick={() => setNotes(false)}>Close</TextButton></div></Dialog>}
    {review && <Dialog title={`Update ${review.manifest.name}`} closeDisabled={pending} onClose={() => setReview(undefined)}><div className="update-dialog"><p>{review.update.current.version} → {review.reference.version}</p><p>{review.manifest.description}</p><h3>Access through Ada</h3>{review.manifest.grants.length ? <ul>{review.manifest.grants.map(grant => <li key={grant}>{grant}{!review.currentGrants.includes(grant) ? ' / New' : ''}</li>)}</ul> : <p>No managed permissions requested.</p>}{Boolean(review.manifest.network?.origins.length) && <><h3>Connected sites</h3><ul>{review.manifest.network!.origins.map(origin => <li key={origin}>{origin}</li>)}</ul></>}
      <p>{review.enabled ? 'The plugin stays enabled after its checks pass.' : 'The plugin stays disabled.'}</p>{Boolean(review.manifest.entries?.desktop || review.manifest.contributes.patches?.length) && <p>A checked build may be required. The current version stays active during preparation.</p>}
      <div className="update-actions"><TextButton disabled={pending} onClick={() => setReview(undefined)}>Cancel</TextButton><TextButton className="dialog-primary" disabled={pending} onClick={() => void run('plugin-apply', async () => { await window.ada.applyPluginUpdate(review.id); setReview(undefined); setNotice('Update requested. Open Settings > Plugins for progress and any prepared build review.'); })}>{busy === 'plugin-apply' ? 'Updating…' : review.update.selected ? 'Update plugin' : 'Keep downloaded version'}</TextButton></div>
    </div></Dialog>}
  </section>;
}
