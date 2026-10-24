import { Component, Suspense, lazy, useCallback, useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { compiledPlugins } from 'ada:compiled-plugin-contributions';
import type { PluginBinding, PluginInstalled, PluginSettings, PluginView } from '../../../../packages/protocol/src/plugins.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import { SelectField } from './design-system/select.tsx';
import { Dialog } from './design-system/dialog.tsx';
import { mountPluginStyles } from './plugin-styles.ts';
import { PluginSandboxView } from './plugin-sandbox-view.tsx';
import { pluginBinding, runPluginAction, usePluginLibrary } from './plugin-library-state.ts';

export type PluginSettingsProps = { binding: PluginBinding; viewId?: string; action(id: string, args?: Record<string, unknown>, expectedStateRevision?: number): Promise<unknown> };
const loaded = new Map<string, ComponentType<PluginSettingsProps>>();
function compiled(item: PluginInstalled) {
  const registered = compiledPlugins.find(entry => entry.reference.id === item.reference.id && entry.reference.version === item.reference.version && entry.reference.digest === item.reference.digest);
  if (!registered) return;
  let component = loaded.get(item.reference.digest);
  if (!component) { component = lazy(registered.load); loaded.set(item.reference.digest, component); }
  return component;
}
export function hasCompiledPlugin(item: PluginInstalled) { return compiledPlugins.some(entry => entry.reference.id === item.reference.id && entry.reference.version === item.reference.version && entry.reference.digest === item.reference.digest); }

function CompiledContent({ item, binding, viewId, action, View }: PluginSettingsProps & { item: PluginInstalled; View: ComponentType<PluginSettingsProps> }) {
  const [ready, setReady] = useState(false), [error, setError] = useState<Error>();
  useEffect(() => {
    let current = true;
    const styles = compiledPlugins.find(entry => entry.reference.digest === item.reference.digest)?.styles ?? [];
    const mounted = mountPluginStyles(item.reference.digest, styles);
    void mounted.ready.then(() => { if (current) setReady(true); }, failure => { if (current) setError(failure instanceof Error ? failure : new Error('Plugin styles could not load.')); });
    return () => { current = false; mounted.release(); };
  }, [item.reference.digest]);
  if (error) throw error;
  return ready ? <Suspense fallback={<p role="status">Opening {item.manifest.name}…</p>}><View binding={binding} viewId={viewId} action={action} /></Suspense> : <p role="status">Opening {item.manifest.name}…</p>;
}

class PluginViewBoundary extends Component<{ children: ReactNode; name: string; manage(): void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <InlineNotice tone="danger">{this.props.name} could not open.<TextButton onClick={this.props.manage}>Manage plugins</TextButton></InlineNotice> : this.props.children; }
}

function DeclarativeSettings({ descriptor, binding, action }: PluginSettingsProps & { descriptor: PluginSettings }) {
  const [draft, setDraft] = useState<Record<string, string | boolean>>({}), [state, setState] = useState<unknown>(), [error, setError] = useState<string>(), [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<PluginSettings['actions'][number]>();
  useEffect(() => {
    let current = true;
    void action(descriptor.stateAction).then(value => { if (current) setState(value); }, () => { if (current) setError('Could not read these plugin settings.'); });
    return () => { current = false; };
  }, [binding.generation, descriptor.stateAction]);
  const values = state && typeof state === 'object' ? state as Record<string, unknown> : {};
  async function submit(id: string, fields: string[] | undefined) {
    if (busy) return;
    setBusy(true); setError(undefined);
    try {
      const selected = fields ?? descriptor.fields.map(field => field.id), input: Record<string, unknown> = {};
      for (const key of selected) {
        const field = descriptor.fields.find(field => field.id === key), value = draft[key];
        if (value !== undefined) input[key] = field?.type === 'number' ? Number(value) : value;
      }
      setState(await action(id, input));
      setDraft(previous => Object.fromEntries(Object.entries(previous).filter(([key]) => descriptor.fields.find(field => field.id === key)?.type !== 'secret')));
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Could not update these settings.'); }
    finally { setBusy(false); }
  }
  return <section className="provider-connection" aria-label={descriptor.title}>
    <div className="provider-heading"><Icon name="connections" /><h4>{descriptor.title}</h4></div>
    {descriptor.description && <p className="setting-detail">{descriptor.description}</p>}
    <div className="plugin-settings-fields">{descriptor.fields.map(field => {
      const stored = values[field.id];
      const value = draft[field.id] ?? (field.type === 'secret' ? '' : typeof stored === 'boolean' || typeof stored === 'string' || typeof stored === 'number' ? stored : '');
      return <div key={field.id} className={field.type === 'boolean' ? 'plugin-boolean' : 'plugin-field'}>
        {!['boolean', 'select'].includes(field.type) && <span>{field.label}</span>}
        {field.type === 'boolean' ? <label><input className="ui-switch" role="switch" type="checkbox" checked={value === true} disabled={busy} onChange={event => setDraft(previous => ({ ...previous, [field.id]: event.target.checked }))} /><span>{field.label}</span></label>
          : field.type === 'select' ? <SelectField label={field.label} disabled={busy} value={String(value)} options={field.options ?? []} onChange={value => setDraft(previous => ({ ...previous, [field.id]: value }))} />
          : <input aria-label={field.label} type={field.type === 'secret' ? 'password' : field.type === 'number' ? 'number' : 'text'} disabled={busy} value={String(value)} autoComplete="off" spellCheck={false} onChange={event => setDraft(previous => ({ ...previous, [field.id]: event.target.value }))} />}
        {field.description && <span className="setting-detail">{field.description}</span>}
      </div>;
    })}</div>
    <div className="plugin-actions">{descriptor.actions.map(item => <TextButton key={item.id} disabled={busy} onClick={() => { if (item.confirm) setConfirmation(item); else void submit(item.id, item.fields); }}>{item.label}</TextButton>)}</div>
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {confirmation && <Dialog title={confirmation.label} onClose={() => setConfirmation(undefined)}><div className="plugin-confirm"><p>{confirmation.confirm}</p><div className="plugin-actions"><TextButton onClick={() => setConfirmation(undefined)}>Cancel</TextButton><TextButton onClick={() => { const item = confirmation; setConfirmation(undefined); void submit(item.id, item.fields); }}>{confirmation.label}</TextButton></div></div></Dialog>}
  </section>;
}

export function PluginContributionView({ item, binding, host = 'server', hostId, view, settings, manage }: { item: PluginInstalled; binding: PluginBinding; host?: 'server' | 'desktop'; hostId: string; view?: PluginView; settings?: PluginSettings; manage(): void }) {
  const View = useMemo(() => compiled(item), [item.reference.digest]);
  const action = useCallback(async (id: string, args: Record<string, unknown> = {}, revision?: number) => {
    const value = await runPluginAction(binding, id, args, revision, host, hostId);
    const descriptor = item.manifest.contributes.actions?.find(action => action.id === id);
    if (descriptor?.purpose === 'connect' && value && typeof value === 'object' && 'url' in value && typeof value.url === 'string') await window.ada.openPluginLink(binding, value.url, host, hostId);
    return value;
  }, [item.reference.digest, binding.generation, binding.grantRevision, binding.releaseDigest, host, hostId]);
  return <PluginViewBoundary key={item.reference.digest} name={item.manifest.name} manage={manage}>
    {settings ? <DeclarativeSettings descriptor={settings} binding={binding} action={action} />
      : view?.kind === 'sandbox' ? <PluginSandboxView item={item} view={view} binding={binding} host={host} hostId={hostId} />
      : view && View ? <CompiledContent item={item} View={View} binding={binding} viewId={view.id} action={action} />
      : view ? <InlineNotice>{item.manifest.name} needs its matching desktop build.<TextButton onClick={manage}>Manage plugins</TextButton></InlineNotice> : null}
  </PluginViewBoundary>;
}

export function PluginConnections({ visible, manage }: { visible: boolean; manage(): void }) {
  const { library, error, refresh } = usePluginLibrary('server', visible);
  if (!visible) return null;
  const connections = library && !library.recovery ? library.installed.flatMap(item => {
    const binding = pluginBinding(library, item);
    return binding && (item.manifest.contributes.settings?.length || item.manifest.contributes.views?.some(view => view.slot === 'settings')) ? [{ item, binding }] : [];
  }) : [];
  return <>
    {error && <InlineNotice tone="warning">{error}<TextButton onClick={() => void refresh()}>Retry</TextButton></InlineNotice>}
    {library?.recovery && <InlineNotice tone="warning">{library.recovery.reason}<TextButton onClick={manage}>Manage plugins</TextButton></InlineNotice>}
    {connections.map(({ item, binding }) => <div key={`${library!.host.id}/${item.reference.digest}`}>
      {item.manifest.contributes.settings?.map(settings => <PluginContributionView key={settings.id} item={item} binding={binding} hostId={library!.host.id} settings={settings} manage={manage} />)}
      {item.manifest.contributes.views?.filter(view => view.slot === 'settings').map(view => <PluginContributionView key={view.id} item={item} binding={binding} hostId={library!.host.id} view={view} manage={manage} />)}
    </div>)}
    {library && !connections?.length && <div className="plugin-connections-empty"><Icon name="connections" /><p>Enable an integration in your plugin library to connect its account.</p><TextButton onClick={manage}>Open plugins</TextButton></div>}
  </>;
}

export function PluginMark({ item, host = 'server', hostId }: { item: PluginInstalled; host?: 'server' | 'desktop'; hostId?: string }) {
  const brand = item.manifest.contributes.views?.find(view => view.brand)?.brand;
  const [asset, setAsset] = useState<string>();
  useEffect(() => {
    let current = true; setAsset(undefined);
    if (brand?.icon && hostId) void window.ada.pluginAsset(item.reference, brand.icon, host, hostId).then(value => { if (current) setAsset(value); }, () => undefined);
    return () => { current = false; };
  }, [item.reference.digest, brand?.icon, host, hostId]);
  return asset ? brand?.color ? <span className="plugin-custom-mark" aria-hidden="true" style={{ maskImage: `url(${asset})`, backgroundColor: brand.color }} /> : <img className="plugin-custom-mark" src={asset} alt="" draggable={false} onError={() => setAsset(undefined)} /> : <Icon name={item.manifest.contributes.themes?.length ? 'palette' : item.manifest.contributes.patches?.length ? 'git-branch' : 'puzzle'} />;
}
