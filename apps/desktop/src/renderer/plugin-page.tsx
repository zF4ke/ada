import { useState } from 'react';
import type { PluginInstalled, PluginLibraryState } from '../../../../packages/protocol/src/plugins.ts';
import { Icon, InlineNotice, Spinner, TextButton } from './design-system/components.tsx';
import { ViewTabs } from './design-system/view-tabs.tsx';
import { hasCompiledPlugin, PluginContributionView, PluginMark } from './plugin-host.tsx';
import { pluginBinding, type PluginHost } from './plugin-library-state.ts';

export const executablePlugin = (item: PluginInstalled) => Boolean(item.manifest.entries?.server || item.manifest.entries?.desktop || item.manifest.contributes.patches?.length);
export const pluginHasFeatures = (item: PluginInstalled) => !item.manifest.contributes.themes?.length || executablePlugin(item) || item.manifest.grants.length > 0 || Object.keys(item.manifest.dependencies).length > 0 || Object.entries(item.manifest.contributes).some(([kind, values]) => kind !== 'themes' && values?.length);

/** Configuration stays bound to the host and package that opened this page. */
export function PluginPage({ item, host, hostId, library, busy, initialAccess, change, update, uninstall, close, operations }: {
  item: PluginInstalled; host: PluginHost; hostId: string; library?: PluginLibraryState; busy: boolean; initialAccess?: boolean;
  change(enabled: boolean, grants?: string[]): Promise<void>; update(): Promise<unknown>; uninstall(): Promise<unknown>; close(): void; operations(): void;
}) {
  const selection = library?.state.active.packages.find(entry => entry.package.digest === item.reference.digest && entry.package.id === item.reference.id);
  const configured = Boolean(item.manifest.contributes.settings?.length || item.manifest.contributes.views?.some(view => view.slot === 'settings'));
  const [view, setView] = useState<'settings' | 'overview' | 'access'>(initialAccess ? 'access' : configured && selection?.enabled ? 'settings' : 'overview');
  const [grants, setGrants] = useState(selection?.grants ?? item.manifest.grants), [error, setError] = useState<string>(), [saving, setSaving] = useState(false);
  const changedHost = !library || library.host.id !== hostId;
  const stale = changedHost || !library?.installed.some(entry => entry.reference.digest === item.reference.digest && entry.reference.id === item.reference.id);
  const binding = library && !stale && !library.recovery ? pluginBinding(library, item) : undefined;
  const pending = library?.state.pending?.desired.find(entry => entry.package.id === item.reference.id);
  const needsBuild = Boolean(item.manifest.contributes.patches?.length || item.manifest.entries?.desktop && !hasCompiledPlugin(item));
  const code = executablePlugin(item), features = pluginHasFeatures(item), origin = item.receipt.origin;
  async function run(action: () => Promise<unknown>) {
    if (saving || stale) return;
    setSaving(true); setError(undefined);
    try { await action(); } catch (failure) { setError(failure instanceof Error ? failure.message : 'The plugin change could not finish.'); }
    finally { setSaving(false); }
  }
  return <section className="plugin-page" aria-label={`${item.manifest.name} plugin`}>
    <TextButton icon="arrow" className="back-link" autoFocus onClick={close}>Back to plugins</TextButton>
    <header className="plugin-page-heading"><PluginMark item={item} host={host} hostId={hostId} /><div><h3>{item.manifest.name}</h3><div className="plugin-page-meta">{item.manifest.author && <span>By {item.manifest.author}</span>}<span>Version {item.reference.version}</span><span>{host === 'server' ? 'Ada server' : 'Desktop app'}</span></div></div></header>
    <p className="plugin-page-description">{item.manifest.description}</p>
    <ViewTabs<typeof view> label="Plugin details" value={view} options={[
      ...(configured ? [{ id: 'settings' as const, label: 'Settings', icon: 'settings' as const }] : []),
      { id: 'overview', label: 'Overview', icon: 'document' }, ...(features ? [{ id: 'access' as const, label: 'Access', icon: 'key' as const }] : []),
    ]} onChange={setView} />
    {stale && <InlineNotice tone="warning">{changedHost ? 'The plugin host changed. Return to the library before making changes.' : 'This package is no longer available on this host. Return to the library.'}</InlineNotice>}
    {!stale && <div className="plugin-page-operation" role="status">{busy && !['ready', 'blocked'].includes(library?.state.pending?.status ?? '') ? <Spinner /> : <Icon name={library?.state.pending?.status === 'blocked' ? 'alert' : busy ? 'checkpoint' : features ? selection?.enabled ? 'check' : 'pause' : 'palette'} />}<span>{busy ? library?.state.pending?.status === 'ready' ? 'Changes ready for review' : library?.state.pending?.status === 'blocked' ? 'Changes need attention' : 'Changing plugin features…' : pending ? `${pending.enabled ? 'Enable' : 'Disable'} pending` : features ? selection?.enabled ? 'Enabled' : 'Disabled' : 'Palette available'}</span>{busy && <TextButton onClick={operations}>View operations</TextButton>}</div>}
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {configured && <div hidden={view !== 'settings'} className="plugin-page-content">
      {binding ? <>
        {item.manifest.contributes.settings?.map(settings => <PluginContributionView key={settings.id} item={item} binding={binding} host={host} hostId={hostId} settings={settings} manage={() => setView('overview')} />)}
        {item.manifest.contributes.views?.filter(view => view.slot === 'settings').map(view => <PluginContributionView key={view.id} item={item} binding={binding} host={host} hostId={hostId} view={view} manage={() => setView('overview')} />)}
      </> : <InlineNotice>{library?.recovery?.reason ?? 'Enable this plugin to connect its account and configure its features.'}{!stale && !library?.recovery && <TextButton icon="key" onClick={() => setView('access')}>Review access</TextButton>}</InlineNotice>}
    </div>}
    <div hidden={view !== 'overview'} className="plugin-page-content">
      <dl className="plugin-facts"><div><dt>State</dt><dd>{pending ? `${pending.enabled ? 'Enable' : 'Disable'} pending` : features ? selection?.enabled ? 'Enabled' : 'Disabled' : 'Palette available'}</dd></div><div><dt>Source</dt><dd>{origin.kind === 'git' ? origin.url : origin.kind === 'local' ? origin.path : origin.kind === 'catalog' ? origin.catalog : origin.kind === 'bundled' ? 'Included with Ada' : origin.url ?? origin.path ?? 'Imported package'}</dd></div>{origin.kind === 'git' && <div><dt>Commit</dt><dd><code>{origin.commit}</code></dd></div>}<div><dt>License</dt><dd>{item.manifest.license}</dd></div><div><dt>Package</dt><dd><code>{item.reference.id}</code><br /><code>{item.reference.digest}</code></dd></div></dl>
      {Object.keys(item.manifest.dependencies).length > 0 && <section><h4>Dependencies</h4><ul>{Object.entries(item.manifest.dependencies).map(([id, range]) => <li key={id}>{id} {range}</li>)}</ul></section>}
      {item.manifest.contributes.patches?.length ? <section><h4>Source changes</h4><p>These patches build and check a personal release. Ada keeps the working release if preparation fails. Applying the checked release restarts Ada.</p><ul className="plugin-file-list">{item.manifest.contributes.patches.map(patch => <li key={patch.id}><Icon name="git-branch" /><span>{patch.id}<small>{patch.inputs.map(input => input.path).join(', ')}</small></span></li>)}</ul></section> : null}
      {!features && item.manifest.contributes.themes?.length ? <p>Choose this palette in the library. Choosing colors does not enable executable plugin features.</p> : null}
      <div className="plugin-actions">{features && <TextButton icon="key" disabled={stale} onClick={() => setView('access')}>{selection?.enabled ? 'Manage access' : 'Enable features'}</TextButton>}<TextButton icon="refresh" disabled={busy || saving || stale} onClick={() => void run(update)}>Update</TextButton><TextButton icon="trash" disabled={busy || saving || stale} onClick={() => void run(uninstall)}>Uninstall</TextButton></div>
    </div>
    <div hidden={view !== 'access'} className="plugin-page-content">
      {code && <p>This package runs trusted code with your Windows account's access. Its process isolates crashes; it is not an operating-system sandbox.</p>}
      {item.manifest.grants.length > 0 && <section><h4>Access through Ada</h4><p className="setting-detail">These permissions control Ada's managed APIs. Trusted code still has your Windows account's access.</p><div className="plugin-grants">{item.manifest.grants.map(grant => <label key={grant}><input className="ui-switch" role="switch" type="checkbox" checked={grants.includes(grant)} disabled={busy || saving || stale} onChange={event => setGrants(values => event.target.checked ? [...values, grant] : values.filter(value => value !== grant))} /><span>{grant}</span></label>)}</div></section>}
      <div className="plugin-actions"><button className="plugin-primary" disabled={busy || saving || stale} onClick={() => void run(() => change(true, grants))}><Icon name="check" />{saving ? 'Saving…' : selection?.enabled ? 'Save access' : needsBuild ? 'Enable and prepare release' : 'Enable plugin'}</button>{selection?.enabled && <TextButton disabled={busy || saving || stale} onClick={() => void run(() => change(false, grants))}>Disable plugin</TextButton>}</div>
    </div>
  </section>;
}
