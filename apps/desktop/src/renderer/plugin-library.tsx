import { useEffect, useState } from 'react';
import type { PluginCatalog, PluginInstalled, PluginManagementCommand, PluginRef, PluginSelection } from '../../../../packages/protocol/src/plugins.ts';
import type { ThemeState } from '../../../../packages/protocol/src/theme.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import { Dialog } from './design-system/dialog.tsx';
import { hasCompiledPlugin, PluginMark } from './plugin-host.tsx';
import { usePluginLibrary, type PluginHost } from './plugin-library-state.ts';
import './plugin-library.css';
import { planPluginDisable } from '../../../../packages/plugins/src/dependents.ts';

type Filter = 'all' | 'integrations' | 'themes' | 'patches';
const executable = (item: PluginInstalled) => Boolean(item.manifest.entries?.server || item.manifest.entries?.desktop || item.manifest.contributes.patches?.length);
const matches = (item: PluginInstalled, filter: Filter) => filter === 'all' || filter === 'themes' && item.manifest.contributes.themes?.length || filter === 'patches' && item.manifest.contributes.patches?.length || filter === 'integrations' && (item.manifest.contributes.tools?.length || item.manifest.contributes.settings?.length || item.manifest.contributes.views?.length);
const phases: Record<string, string> = { acquiring: 'Acquiring package', validating: 'Checking package', resolving: 'Resolving dependencies', building: 'Building personal release', checking: 'Running checks', staging: 'Preparing release', adopting: 'Applying release', stopping: 'Stopping plugin work' };

function InstallPlugin({ host, install, close }: { host: PluginHost; install(command: PluginManagementCommand): Promise<unknown>; close(): void }) {
  const [method, setMethod] = useState<'local' | 'archive' | 'git'>('local'), [url, setUrl] = useState(''), [ref, setRef] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<string>();
  async function submit() {
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      const source = method === 'git' ? { kind: 'git' as const, url: url.trim(), ref: ref.trim() || 'HEAD' } : await window.ada.choosePluginSource(method, host);
      if (source) { await install({ kind: 'install', source }); close(); }
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not install this plugin.'); }
    finally { setBusy(false); }
  }
  return <Dialog title="Install a plugin" onClose={close}><div className="plugin-dialog-body">
    <div className="plugin-methods" role="tablist" aria-label="Plugin source">{([{ id: 'local', name: 'Folder', icon: 'group' }, { id: 'git', name: 'Git', icon: 'git-branch' }, { id: 'archive', name: 'Package', icon: 'document' }] as const).map(item => <button key={item.id} role="tab" aria-selected={method === item.id} disabled={busy} onClick={() => setMethod(item.id)}><Icon name={item.icon} />{item.name}</button>)}</div>
    {method === 'git' ? <div className="plugin-settings-fields"><label className="plugin-field"><span>Repository URL</span><input aria-label="Repository URL" placeholder="https://github.com/owner/plugin" value={url} onChange={event => setUrl(event.target.value)} autoComplete="off" spellCheck={false} /></label><label className="plugin-field"><span>Branch, tag or commit</span><input aria-label="Branch, tag or commit" placeholder="HEAD" value={ref} onChange={event => setRef(event.target.value)} autoComplete="off" spellCheck={false} /></label><p className="setting-detail">Ada records the exact commit it installs. The package stays disabled until you enable it.</p></div>
      : <p>Choose {method === 'local' ? 'a folder containing ada-plugin.json' : 'an .ada-plugin package'} {host === 'server' ? 'on the server PC' : 'on this PC'}.</p>}
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    <div className="plugin-actions"><TextButton onClick={close} disabled={busy}>Cancel</TextButton><button className="plugin-primary" disabled={busy || method === 'git' && !url.trim()} onClick={() => void submit()}><Icon name={busy ? 'clock' : 'plus'} />{busy ? 'Accepting package…' : method === 'git' ? 'Install from Git' : 'Choose package'}</button></div>
  </div></Dialog>;
}

function PluginDetails({ item, host, hostId, selection, pending, theme, busy, change, applyTheme, close }: { item: PluginInstalled; host: PluginHost; hostId: string; selection?: PluginSelection; pending?: PluginSelection; theme: ThemeState | undefined; busy: boolean; change(enabled: boolean, grants?: string[]): Promise<void>; applyTheme(id: string): Promise<void>; close(): void }) {
  const [grants, setGrants] = useState(selection?.grants ?? item.manifest.grants), [error, setError] = useState<string>(), [saving, setSaving] = useState(false);
  const origin = item.receipt.origin;
  const needsBuild = Boolean(item.manifest.contributes.patches?.length || item.manifest.entries?.desktop && !hasCompiledPlugin(item));
  async function save(enabled: boolean) { setSaving(true); setError(undefined); try { await change(enabled, grants); close(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not change this plugin.'); } finally { setSaving(false); } }
  return <Dialog title={item.manifest.name} onClose={close}><div className="plugin-dialog-body">
    <div className="plugin-detail-heading"><PluginMark item={item} host={host} hostId={hostId} /><p>{item.manifest.description}</p></div>
    <dl className="plugin-facts"><div><dt>Version</dt><dd>{item.reference.version}</dd></div><div><dt>Runs on</dt><dd>{item.manifest.hosts.join(' and ')}</dd></div><div><dt>Source</dt><dd>{origin.kind === 'git' ? origin.url : origin.kind === 'local' ? origin.path : origin.kind === 'catalog' ? origin.catalog : origin.kind === 'bundled' ? 'Included with Ada' : origin.url ?? origin.path ?? 'Imported package'}</dd></div>{origin.kind === 'git' && <div><dt>Commit</dt><dd><code>{origin.commit}</code></dd></div>}<div><dt>Package digest</dt><dd><code>{item.reference.digest}</code></dd></div><div><dt>License</dt><dd>{item.manifest.license}</dd></div></dl>
    {executable(item) && <p className="plugin-trust">This package runs trusted code with your Windows account's access. Its process isolates crashes; it is not an operating-system sandbox.</p>}
    {item.manifest.contributes.patches?.length ? <section><h3>Source changes</h3><p>Enabling or disabling these patches builds and checks a personal release. Ada keeps the working release if preparation fails.</p><ul className="plugin-file-list">{item.manifest.contributes.patches.map(patch => <li key={patch.id}><Icon name="git-branch" /><span>{patch.id}<small>{patch.inputs.map(input => input.path).join(', ')}</small></span></li>)}</ul><p className="setting-detail">Applying the checked release restarts Ada. Textual conflicts need repair before the update can continue.</p></section> : null}
    {Object.keys(item.manifest.dependencies).length > 0 && <section><h3>Dependencies</h3><ul>{Object.entries(item.manifest.dependencies).map(([id, range]) => <li key={id}>{id} {range}</li>)}</ul></section>}
    {item.manifest.grants.length > 0 && <section><h3>Access through Ada</h3><p className="setting-detail">These control Ada's managed APIs. Trusted code still has your Windows account's access.</p><div className="plugin-grants">{item.manifest.grants.map(grant => <label key={grant}><input className="ui-switch" role="switch" type="checkbox" checked={grants.includes(grant)} disabled={busy || saving} onChange={event => setGrants(values => event.target.checked ? [...values, grant] : values.filter(value => value !== grant))} /><span>{grant}</span></label>)}</div></section>}
    {item.manifest.contributes.themes?.length ? <section><h3>Themes</h3>{item.manifest.contributes.themes.map(value => <div className="plugin-theme-choice" key={value.id}><span className="plugin-swatches" aria-hidden="true">{Object.values(value.tokens).slice(0, 5).map((color, index) => <span key={index} style={{ backgroundColor: color }} />)}</span><span>{value.name}</span><TextButton disabled={busy || saving} onClick={() => void applyTheme(value.id).catch(failure => setError(failure instanceof Error ? failure.message : 'Could not apply this theme.'))}>{theme?.selection?.package.digest === item.reference.digest && theme.selection.themeId === value.id ? 'Selected' : 'Apply theme'}</TextButton></div>)}</section> : null}
    {pending && <p className="setting-detail">Requested state: {pending.enabled ? 'enabled' : 'disabled'}. The running build changes after preparation and adoption.</p>}
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    <div className="plugin-actions"><TextButton onClick={close} disabled={saving}>Close</TextButton><button className="plugin-primary" disabled={busy || saving} onClick={() => void save(true)}><Icon name={saving ? 'clock' : 'check'} />{saving ? 'Preparing…' : selection?.enabled ? 'Save access' : needsBuild ? 'Enable and prepare release' : 'Enable plugin'}</button>{selection?.enabled && <TextButton disabled={busy || saving} onClick={() => void save(false)}>Disable plugin</TextButton>}</div>
  </div></Dialog>;
}

export function PluginLibrary({ visible }: { visible: boolean }) {
  const [host, setHost] = useState<PluginHost>('server'), [filter, setFilter] = useState<Filter>('all'), [query, setQuery] = useState(''), [details, setDetails] = useState<PluginInstalled>(), [installing, setInstalling] = useState(false);
  const [tab, setTab] = useState<'installed' | 'browse'>('installed'), [catalogUrl, setCatalogUrl] = useState(''), [catalog, setCatalog] = useState<PluginCatalog>(), [catalogBusy, setCatalogBusy] = useState(false), [catalogError, setCatalogError] = useState<string>();
  const [theme, setTheme] = useState<ThemeState>();
  const [localError, setLocalError] = useState<string>();
  const [disableReview, setDisableReview] = useState<{ packageName: string; hostId: string; generation: number; packages: PluginSelection[]; names: string[]; uninstall?: PluginRef }>();
  const { library, error, busy, refresh, command } = usePluginLibrary(host, visible);
  useEffect(() => { if (visible) void window.ada.theme().then(setTheme, () => undefined); }, [visible]);
  useEffect(() => { setDetails(undefined); setDisableReview(undefined); setCatalog(undefined); setCatalogError(undefined); }, [host]);
  const pending = library?.state.pending;
  const changing = busy || Boolean(pending);
  const selection = (item: PluginInstalled) => library?.state.active.packages.find(selected => selected.package.id === item.reference.id && selected.package.digest === item.reference.digest);
  async function change(item: PluginInstalled, enabled: boolean, grants?: string[]) {
    if (!library) return;
    const before = library.state.active.packages.find(selected => selected.package.id === item.reference.id), allowed = grants ?? before?.grants ?? item.manifest.grants;
    const grantRevision = before ? before.grantRevision + Number(JSON.stringify([...before.grants].sort()) !== JSON.stringify([...allowed].sort())) : 1;
    const next: PluginSelection = { package: item.reference, enabled, grants: allowed, grantRevision };
    const desired = [...library.state.active.packages.filter(selected => selected.package.id !== item.reference.id), next];
    if (!enabled) {
      const plan = planPluginDisable(desired, library.installed, item.reference.id);
      if (plan.dependents.length) {
        setDisableReview({ packageName: item.manifest.name, hostId: library.host.id, generation: library.state.active.generation, packages: plan.packages, names: plan.dependents.map(id => library.installed.find(item => item.reference.id === id)?.manifest.name ?? id) });
        return;
      }
    }
    await command({ kind: 'select', expectedGeneration: library.state.active.generation, packages: desired });
  }
  async function applyTheme(item: PluginInstalled, id: string) {
    if (host !== 'desktop') throw new Error('Install this theme on This PC before applying it.');
    setTheme(await window.ada.setTheme({ package: item.reference, themeId: id })); await refresh();
  }
  async function uninstall(item: PluginInstalled) {
    if (!library) return;
    const plan = planPluginDisable(library.state.active.packages, library.installed, item.reference.id);
    if (plan.dependents.length) {
      setDisableReview({ packageName: item.manifest.name, hostId: library.host.id, generation: library.state.active.generation, packages: plan.packages, names: plan.dependents.map(id => library.installed.find(item => item.reference.id === id)?.manifest.name ?? id), uninstall: item.reference });
      return;
    }
    await command({ kind: 'uninstall', package: item.reference, expectedGeneration: library.state.active.generation });
  }
  async function confirmDependentChange() {
    if (!disableReview) return;
    if (!library || library.host.id !== disableReview.hostId || library.state.active.generation !== disableReview.generation) { setLocalError('The plugin selection changed. Close this review and try again.'); return; }
    await command(disableReview.uninstall ? { kind: 'uninstall', package: disableReview.uninstall, expectedGeneration: disableReview.generation, disableDependents: true } : { kind: 'select', expectedGeneration: disableReview.generation, packages: disableReview.packages });
    setDisableReview(undefined);
  }
  const items = library?.installed.filter(item => item.manifest.hosts.includes(host) && (host !== 'desktop' || item.receipt.origin.kind !== 'bundled' || !item.manifest.entries?.server) && matches(item, filter) && `${item.manifest.name} ${item.manifest.description} ${item.reference.id}`.toLocaleLowerCase().includes(query.toLocaleLowerCase())).sort((a, b) => a.manifest.name.localeCompare(b.manifest.name));
  return <section className="plugin-library" aria-label="Plugin library">
    <div className="plugin-library-heading"><h3 className="sr-only">Plugin library</h3><div className="plugin-host-tabs" role="tablist" aria-label="Plugin host">{([{ id: 'server', name: 'Server', icon: 'server' }, { id: 'desktop', name: 'This PC', icon: 'laptop' }] as const).map(item => <button role="tab" key={item.id} aria-selected={host === item.id} onClick={() => setHost(item.id)}><Icon name={item.icon} />{item.name}</button>)}</div><div className="plugin-library-tools"><TextButton icon={tab === 'browse' ? 'history' : 'search'} onClick={() => setTab(tab === 'browse' ? 'installed' : 'browse')}>{tab === 'browse' ? 'Installed' : 'Browse'}</TextButton><TextButton icon="plus" onClick={() => setInstalling(true)} disabled={busy}>Install</TextButton></div></div>
    {library?.recovery && <InlineNotice tone="warning">{library.recovery.reason} Disable or repair the affected plugin to resume its capabilities.</InlineNotice>}
    {tab === 'installed' ? <>
      <label className="plugin-search"><Icon name="search" /><input aria-label="Search installed plugins" placeholder="Find a plugin…" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <div className="plugin-filters" role="group" aria-label="Plugin types">{([{ id: 'all', name: 'All', icon: 'grid' }, { id: 'integrations', name: 'Integrations', icon: 'connections' }, { id: 'themes', name: 'Themes', icon: 'palette' }, { id: 'patches', name: 'Patches', icon: 'git-branch' }] as const).map(item => <button key={item.id} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}><Icon name={item.icon} />{item.name}</button>)}</div>
      {pending && <section className="plugin-pending" aria-label="Pending plugin change"><h4><Icon name={pending.status === 'blocked' ? 'alert' : pending.status === 'ready' ? 'checkpoint' : 'clock'} />{pending.status === 'blocked' ? 'Changes need attention' : pending.status === 'ready' ? 'Changes ready for review' : 'Preparing changes'}</h4>{pending.error && <p>{pending.error}</p>}{library?.progress.map(progress => <div className="plugin-progress" key={progress.id}><span>{phases[progress.phase] ?? progress.phase}</span>{progress.detail && <p className="setting-detail">{progress.detail}</p>}{progress.totalBytes !== undefined && progress.bytes !== undefined ? <><progress value={progress.bytes} max={progress.totalBytes || 1} aria-label={phases[progress.phase] ?? progress.phase} /><span>{progress.bytes.toLocaleString()} of {progress.totalBytes.toLocaleString()} bytes</span></> : <progress aria-label={phases[progress.phase] ?? progress.phase} />}</div>)}<p className="setting-detail">The working release stays selected until the new composition passes its checks.</p><div className="plugin-actions">{pending.status === 'ready' && pending.prepared && <TextButton icon="checkpoint" onClick={() => void window.ada.reviewPluginChange(host, pending.id, library!.state.active.generation).catch(failure => setLocalError(failure instanceof Error ? failure.message : 'Could not open the prepared installer.'))}>Review and apply</TextButton>}<TextButton disabled={busy} onClick={() => void command({ kind: 'cancel-pending', pendingId: pending.id, expectedGeneration: library!.state.active.generation }).catch(() => undefined)}>Cancel changes</TextButton></div></section>}
      {library?.jobs?.filter(job => !['completed', 'cancelled'].includes(job.status) && (!pending || job.kind === 'install')).map(job => <div className="plugin-job" key={job.id}>
        <Icon name={job.status === 'failed' || job.status === 'interrupted' ? 'alert' : 'clock'} /><div><p>{job.kind === 'install' ? 'Installing package' : job.kind === 'update' ? 'Updating package' : 'Changing plugins'}<span>{job.status}</span></p>
          {job.error && <p className="setting-detail">{job.error}</p>}
          {job.progress && <div className="plugin-progress"><span>{phases[job.progress.phase] ?? job.progress.phase}</span>{job.progress.detail && <p className="setting-detail">{job.progress.detail}</p>}{['accepted', 'running'].includes(job.status) && (job.progress.totalBytes !== undefined && job.progress.bytes !== undefined ? <><progress value={job.progress.bytes} max={job.progress.totalBytes || 1} aria-label="Plugin transfer" /><span>{job.progress.bytes.toLocaleString()} of {job.progress.totalBytes.toLocaleString()} bytes</span></> : <progress aria-label="Plugin operation progress" />)}</div>}
          {['accepted', 'running'].includes(job.status) && <TextButton icon="stop" disabled={busy || job.progress?.phase === 'stopping'} onClick={() => void command({ kind: 'cancel-job', jobId: job.id }).catch(() => undefined)}>{job.progress?.phase === 'stopping' ? 'Stopping…' : 'Stop operation'}</TextButton>}
          {['failed', 'interrupted'].includes(job.status) && <TextButton icon="archive" disabled={busy} onClick={() => void command({ kind: 'dismiss-job', jobId: job.id }).catch(() => undefined)}>Dismiss</TextButton>}
        </div></div>)}
      {host === 'desktop' && <div className="plugin-appearance"><Icon name="palette" /><span>{theme?.theme?.name ?? 'Ada appearance'}</span><TextButton disabled={!theme?.selection} onClick={() => void window.ada.setTheme(null).then(setTheme).catch(failure => setLocalError(failure instanceof Error ? failure.message : "Could not restore the default appearance."))}>Use Ada default</TextButton></div>}
      {!library && !error && <p role="status">Reading plugin library…</p>}
      {library?.errors?.map(item => <InlineNotice key={item.digest} tone="warning">{item.error}{item.reference && <TextButton disabled={changing} onClick={() => void command({ kind: 'select', expectedGeneration: library.state.active.generation, packages: library.state.active.packages.filter(selection => selection.package.digest !== item.reference!.digest) }).catch(() => undefined)}>Prepare removal</TextButton>}</InlineNotice>)}
      {items?.length ? <ul className="plugin-rows">{items.map(item => {
        const selected = selection(item), desired = pending?.desired.find(selected => selected.package.id === item.reference.id), enabled = Boolean(selected?.enabled), requested = desired?.enabled ?? enabled;
        return <li className="plugin-row" key={item.reference.digest}><div className="plugin-row-mark"><PluginMark item={item} host={host} hostId={library!.host.id} /></div><div className="plugin-row-copy"><button className="plugin-name" onClick={() => setDetails(item)}>{item.manifest.name}</button><p>{item.manifest.description}</p><div className="plugin-row-meta"><span>{item.reference.version}</span><span>{pending && requested !== enabled ? `${requested ? 'Enable' : 'Disable'} pending` : enabled ? 'Enabled' : 'Disabled'}</span>{item.manifest.contributes.patches?.length ? <span><Icon name="git-branch" />Build required</span> : null}</div><div className="plugin-row-actions"><TextButton onClick={() => setDetails(item)}>Details</TextButton><TextButton disabled={changing} onClick={() => void command({ kind: 'update', package: item.reference, expectedGeneration: library!.state.active.generation }).catch(() => undefined)}>Update</TextButton><TextButton disabled={changing} onClick={() => void uninstall(item).catch(() => undefined)}>Uninstall</TextButton></div></div><label className="plugin-toggle"><span className="sr-only">Enable {item.manifest.name}</span><input className="ui-switch" role="switch" type="checkbox" checked={requested} disabled={changing || Boolean(pending)} onChange={event => { if (item.manifest.contributes.patches?.length || event.target.checked && executable(item) && !selected) setDetails(item); else void change(item, event.target.checked).catch(() => undefined); }} /></label></li>;
      })}</ul> : library && <div className="plugin-empty"><Icon name={query ? 'search' : 'puzzle'} /><p>{query ? 'No plugins match this search.' : 'No plugins in this category.'}</p><TextButton onClick={() => setInstalling(true)}>Install a plugin</TextButton></div>}
    </> : <section className="plugin-browse"><p>Browse a catalog without running its packages. Check the source and access before enabling a plugin.</p><form onSubmit={event => { event.preventDefault(); setCatalogBusy(true); setCatalogError(undefined); void window.ada.pluginCatalog(catalogUrl.trim(), host).then(setCatalog, failure => setCatalogError(failure instanceof Error ? failure.message : 'Could not read this catalog.')).finally(() => setCatalogBusy(false)); }}><label className="plugin-field"><span>Catalog URL</span><input aria-label="Catalog URL" value={catalogUrl} placeholder="https://…/plugins.json" onChange={event => setCatalogUrl(event.target.value)} spellCheck={false} /></label><TextButton disabled={catalogBusy || !catalogUrl.trim()} icon={catalogBusy ? 'clock' : 'search'} type="submit">{catalogBusy ? 'Reading catalog…' : 'Browse catalog'}</TextButton></form>{catalogError && <InlineNotice tone="danger">{catalogError}</InlineNotice>}{catalog && <ul className="plugin-rows">{catalog.packages.map(item => <li key={`${item.id}/${item.version}`} className="plugin-row"><div className="plugin-row-mark"><Icon name="puzzle" /></div><div className="plugin-row-copy"><h4>{item.name}</h4><p>{item.description}</p><span className="setting-detail">{item.version}</span><p className="plugin-catalog-origin">{new URL(item.url).hostname}</p></div><TextButton disabled={busy} onClick={() => void command({ kind: 'install', source: { kind: 'catalog', catalog: catalogUrl.trim(), id: item.id, version: item.version } }).catch(() => undefined)}>Install</TextButton></li>)}</ul>}</section>}
    {error && <InlineNotice tone="danger">{error}<TextButton onClick={() => void refresh()}>Refresh</TextButton></InlineNotice>}
    {localError && <InlineNotice tone="danger">{localError}<TextButton onClick={() => setLocalError(undefined)}>Dismiss</TextButton></InlineNotice>}
    {theme?.error && host === 'desktop' && <InlineNotice>{theme.error}</InlineNotice>}
    {installing && <InstallPlugin host={host} install={command} close={() => setInstalling(false)} />}
    {disableReview && <Dialog title={`${disableReview.uninstall ? 'Uninstall' : 'Disable'} ${disableReview.packageName}?`} onClose={() => setDisableReview(undefined)}><div className="plugin-dialog-body">
      <p>These enabled plugins depend on it. Disable them together in one change.</p>
      <ul>{disableReview.names.map((name, index) => <li key={index}>{name}</li>)}</ul>
      <p className="setting-detail">Saved account access and retained memories stay. Source patches still require a checked release before their code changes.</p>
      <div className="plugin-actions"><TextButton disabled={busy} onClick={() => setDisableReview(undefined)}>Keep enabled</TextButton><button className="plugin-primary" disabled={busy || Boolean(pending)} onClick={() => void confirmDependentChange().catch(() => undefined)}><Icon name="stop" />{disableReview.uninstall ? `Uninstall and disable ${disableReview.names.length} dependent plugins` : `Disable ${disableReview.names.length + 1} plugins`}</button></div>
    </div></Dialog>}

    {details && <PluginDetails item={details} host={host} hostId={library!.host.id} selection={selection(details)} pending={pending?.desired.find(selected => selected.package.id === details.reference.id)} theme={theme} busy={changing} change={(enabled, grants) => change(details, enabled, grants)} applyTheme={id => applyTheme(details, id)} close={() => setDetails(undefined)} />}
  </section>;
}
