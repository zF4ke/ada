import { useEffect, useState } from 'react';
import { groupPluginUpdates, pluginUpdateLocations, type PluginUpdateBatchReview, type UpdateSettings, type UpdateState, type PluginUpdateProgress } from '../../../../packages/protocol/src/updates.ts';
import { Icon, InlineNotice, Spinner, TextButton } from './design-system/components.tsx';
import { Dialog } from './design-system/dialog.tsx';
import { Markdown } from './markdown.tsx';
import './recovery-updates.css';

export function RecoveryUpdates() {
  const [state, setState] = useState<UpdateState>(), [error, setError] = useState<string>(), [busy, setBusy] = useState<string>();
  const [reviewing, setReviewing] = useState(false), [notes, setNotes] = useState(false), [notice, setNotice] = useState<string>();
  const [cancelling, setCancelling] = useState<string[]>([]);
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
    try { await action(); } catch (failure) { if (id !== 'ada-download' && !(failure instanceof Error && failure.message === 'Update cancelled.')) setError(failure instanceof Error ? failure.message : 'The update could not finish.'); } finally { setBusy(undefined); }
  }
  async function cancel(id?: string) {
    const key = id ?? 'active'; if (cancelling.includes(key)) return;
    setCancelling(current => [...current, key]); setError(undefined); setNotice(undefined);
    try { await window.ada.cancelUpdate(id); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not cancel the update.'); }
    finally { setCancelling(current => current.filter(value => value !== key)); }
  }
  const cancelButton = (id?: string, stopping = false) => <TextButton icon="stop" disabled={stopping || cancelling.includes(id ?? 'active')} onClick={() => void cancel(id)}>{stopping || cancelling.includes(id ?? 'active') ? 'Stopping…' : 'Cancel update'}</TextButton>;
  const configure = (settings: UpdateSettings) => void run('settings', () => window.ada.configureUpdates(settings));
  if (!state && !error) return null;
  const review = reviewing ? state?.pluginBatchReview : undefined;
  const groups = groupPluginUpdates(state?.plugins ?? []);
  const pending = Boolean(busy || state?.activity), downloading = state?.activity?.kind === 'ada-download';
  return <section className="recovery-updates" aria-label="Updates">
    <div className="recovery-heading"><h2><Icon name="refresh" />Updates</h2><div className="update-actions">{state?.checking && <TextButton onClick={() => void cancel()}>Cancel check</TextButton>}<TextButton icon="refresh" disabled={pending || state?.checking} onClick={() => void run('check', () => window.ada.checkUpdates())}>{state?.checking ? 'Checking…' : 'Check now'}</TextButton></div></div>
    {state && <>
      <div className="update-preferences"><label><input className="ui-switch" role="switch" type="checkbox" checked={state.settings.automatic} disabled={pending} onChange={event => configure({ ...state.settings, automatic: event.target.checked })} />Check automatically</label><label><input className="ui-switch" role="switch" type="checkbox" checked={state.settings.experimental} disabled={pending} onChange={event => configure({ ...state.settings, experimental: event.target.checked })} />Include experimental releases</label></div>
      <p className="update-description">Checks run quietly. You choose when to download and apply updates.</p>
      <div className="update-row"><div><h3>Ada on this PC</h3><p>{state.currentVersion}{state.ada ? ` → ${state.ada.version}${state.ada.experimental ? ' experimental' : ''}` : ''}</p></div><div className="update-actions">{state.ada && <><TextButton disabled={pending} onClick={() => setNotes(true)}>Release notes</TextButton>{state.download?.ready && state.download.version === state.ada.version ? <TextButton icon="window" disabled={pending} onClick={() => void run('ada-open', () => window.ada.openAdaUpdate())}>Review in Setup</TextButton> : <TextButton icon="arrow" disabled={pending} onClick={() => void run('ada-download', () => window.ada.downloadAdaUpdate())}>{downloading ? 'Downloading…' : 'Download update'}</TextButton>}</>}</div></div>
      {state.download && <div className="update-download" role="status">{downloading ? <><progress value={state.download.bytes} max={state.download.total} aria-label="Ada update download" /><span>{Math.round(state.download.bytes / state.download.total * 100)}%</span><TextButton disabled={state.activity?.cancelling} onClick={() => void window.ada.cancelAdaUpdate().catch(() => setError('Could not cancel the download.'))}>{state.activity?.cancelling ? 'Stopping…' : 'Cancel download'}</TextButton></> : state.download.ready ? <span>Installer verified. Review your components and retained changes in Setup.</span> : state.download.error ? <InlineNotice tone="warning">{state.download.error}</InlineNotice> : null}</div>}
      {(groups.length > 0 || state.pluginBatchReview) && <div className="update-plugin-heading"><h3>Plugin updates</h3><TextButton icon="refresh" disabled={pending || state.checking} onClick={() => state.pluginBatchReview ? setReviewing(true) : void run('plugins-download', async () => { await window.ada.preparePluginUpdates(state.plugins.map(item => item.id)); setReviewing(true); })}>{state.pluginBatchReview ? 'Review downloaded updates' : 'Update all'}</TextButton></div>}
      {groups.map(group => {
        const item = group[0]!;
        const downloaded = state.pluginBatchReview?.items.some(review => group.some(update => review.update.id === update.id));
        const progress = state.pluginProgress?.filter(value => group.some(update => update.id === value.id));
        return <div className="update-row" key={item.id}><div><h3>{item.name}</h3><p>{item.current.version} → {item.version} / {pluginUpdateLocations(group)}</p></div><TextButton disabled={pending || state.checking} icon="puzzle" onClick={() => downloaded ? setReviewing(true) : void run(item.id, async () => { await window.ada.preparePluginUpdates(group.map(update => update.id)); setReviewing(true); })}>{downloaded ? 'Review downloaded update' : 'Download and review'}</TextButton><PluginDownloadProgress name={item.name} progress={progress} /></div>;
      })}
      {['plugins-download', 'plugin-download'].includes(state.activity?.kind ?? '') && <div className="update-description update-status" role="status"><Spinner /><span>{state.activity?.cancelling ? 'Stopping…' : `Downloading${state.activity?.total ? ` ${state.activity.completed ?? 0} of ${state.activity.total}` : ''}…`}</span>{cancelButton(undefined, state.activity?.cancelling)}</div>}
      {['plugins-apply', 'plugin-apply'].includes(state.activity?.kind ?? '') && <div className="update-description update-status" role="status"><Spinner /><span>{state.activity?.cancelling ? 'Stopping remaining requests…' : 'Requesting plugin updates…'}</span>{cancelButton(undefined, state.activity?.cancelling)}</div>}
      {state.pluginOperations?.map(operation => <div className="update-running-operation" key={operation.id} role="group" aria-label={`${operation.name} update`}><div><h3>{operation.name}</h3><p className="update-status" role="status"><Spinner /><span>{operation.cancelling || operation.phase === 'stopping' ? 'Stopping…' : operation.phase === 'checking' ? 'Running checks' : operation.phase === 'building' ? 'Building update' : 'Updating'} / {operation.host === 'desktop' ? 'Desktop app' : 'Ada server'}</span></p></div>{cancelButton(operation.id, operation.cancelling || operation.phase === 'stopping')}</div>)}
      {state.notice && <p className="update-description" role="status">{state.notice}</p>}
      {!state.checking && !state.ada && !state.plugins.length && !state.pluginBatchReview && state.checkedAt && !state.errors.length && <p className="update-description">No newer versions found.</p>}
      {state.errors.map(message => <InlineNotice key={message} tone="warning">{message}</InlineNotice>)}
      {!state.checkedAt && !state.checking && <p className="update-description">Choose Check now to look for available versions.</p>}
    </>}
    {error && <InlineNotice tone="warning">{error}</InlineNotice>}{notice && <p className="update-description" role="status">{notice}</p>}
    {notes && state?.ada && <Dialog size="wide" title={`Ada ${state.ada.version}`} onClose={() => setNotes(false)}><div className="update-dialog"><Markdown text={state.ada.notes || 'No release notes were supplied.'} /><TextButton onClick={() => setNotes(false)}>Close</TextButton></div></Dialog>}
    {review && <Dialog size="wide" title="Review plugin updates" closeDisabled={pending} onClose={() => setReviewing(false)}><div className="update-dialog">
      <PluginReviews review={review} />
      <p>Enabled plugins stay enabled. Disabled plugins stay disabled. Compiled views and source patches may need a checked build.</p>
      <div className="update-actions">{state?.activity?.kind === 'plugins-apply' ? cancelButton(undefined, state.activity.cancelling) : <TextButton disabled={pending} onClick={() => setReviewing(false)}>Cancel</TextButton>}<TextButton className="dialog-primary" disabled={pending} onClick={() => void run('plugins-apply', async () => { await window.ada.applyPluginUpdates(review.id); setReviewing(false); setNotice('Updates requested. Open Settings > Plugins for progress and any prepared build review.'); })}>{busy === 'plugins-apply' ? 'Updating…' : 'Apply updates'}</TextButton></div>
    </div></Dialog>}

  </section>;
}

function PluginReviews({ review }: { review: PluginUpdateBatchReview }) {
  return groupPluginUpdates(review.items.map(item => item.update)).map(group => {
    const items = review.items.filter(item => group.some(update => update.id === item.update.id));
    const first = items[0]!;
    return <section className="update-review-package" key={first.id}>
      <h3>{first.manifest.name}</h3><p>{first.update.current.version} → {first.reference.version} / {pluginUpdateLocations(group)}</p>
      <h4>Access through Ada</h4>{first.manifest.grants.length ? <ul>{first.manifest.grants.map(grant => {
        const added = items.filter(item => !item.currentGrants.includes(grant)).map(item => item.update);
        return <li key={grant}>{grant}{added.length ? ' / New for ' + pluginUpdateLocations(added).toLowerCase() : ''}</li>;
      })}</ul> : <p>No managed permissions requested.</p>}
      {Boolean(first.manifest.network?.origins.length) && <><h4>Connected sites</h4><ul>{first.manifest.network!.origins.map(origin => <li key={origin}>{origin}</li>)}</ul></>}
    </section>;
  });
}

function PluginDownloadProgress({ name, progress }: { name: string; progress?: PluginUpdateProgress[] }) {
  if (!progress?.length) return null;
  const ready = progress.every(item => item.status === 'ready'), queued = progress.every(item => item.status === 'queued');
  const failed = progress.some(item => item.status === 'failed'), stopped = progress.some(item => item.status === 'cancelled');
  const known = progress.every(item => item.total !== undefined && item.bytes !== undefined);
  const total = progress.reduce((sum, item) => sum + (item.total ?? 0), 0), bytes = progress.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
  const label = failed ? 'Download failed' : stopped ? 'Not downloaded' : ready ? 'Downloaded' : queued ? 'Queued' : progress.some(item => item.status === 'checking') ? 'Verifying' : 'Downloading';
  return <div className="update-plugin-progress" data-failed={failed || undefined} role="status"><progress aria-label={`${name} update progress`} {...(ready ? { value: 1, max: 1 } : queued || failed || stopped ? { value: bytes, max: total || 1 } : known && total ? { value: bytes, max: total } : {})} /><span>{label}{!ready && !failed && !stopped && known && total ? ` ${Math.floor(bytes / total * 100)}%` : ''}</span></div>;
}
