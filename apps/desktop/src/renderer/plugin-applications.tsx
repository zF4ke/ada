import { useState } from 'react';
import type { PluginBinding, PluginInstalled, PluginView } from '../../../../packages/protocol/src/plugins.ts';
import { PluginContributionView, PluginMark } from './plugin-host.tsx';
import { pluginBinding, usePluginLibrary, type PluginHost } from './plugin-library-state.ts';
import { Dialog } from './design-system/dialog.tsx';
import { Icon } from './design-system/components.tsx';
import { openPluginSettings } from './model-settings-events.ts';

type OpenView = { item: PluginInstalled; binding: PluginBinding; view: PluginView; host: PluginHost; hostId: string };
export function PluginApplications() {
  const server = usePluginLibrary('server', true), desktop = usePluginLibrary('desktop', true);
  const [opened, setOpened] = useState<OpenView>();
  const sources = [{ host: 'server' as const, ...server }, { host: 'desktop' as const, ...desktop }];
  const views = sources.flatMap(source => source.library && !source.library.recovery ? source.library.installed.flatMap(item => {
    const binding = pluginBinding(source.library!, item);
    return binding ? (item.manifest.contributes.views ?? []).filter(view => view.slot === 'navigation').map(view => ({ item, binding, view, host: source.host, hostId: source.library!.host.id })) : [];
  }) : []);
  const current = opened && views.find(value => value.hostId === opened.hostId && value.item.reference.digest === opened.item.reference.digest && value.view.id === opened.view.id);
  return <>
    {views.length > 0 && <section className="plugin-applications" aria-label="Plugin apps">{views.map(value => <button className="plugin-view-link" key={`${value.hostId}/${value.item.reference.digest}/${value.view.id}`} onClick={() => setOpened(value)}><PluginMark item={value.item} host={value.host} hostId={value.hostId} /><span>{value.view.title}</span><Icon name="arrow" /></button>)}</section>}
    {opened && <Dialog title={opened.view.title} onClose={() => setOpened(undefined)}><div className="plugin-dialog-body">{current ? <PluginContributionView item={current.item} binding={current.binding} view={current.view} host={current.host} hostId={current.hostId} manage={() => { setOpened(undefined); openPluginSettings(); }} /> : <p>This plugin view is no longer enabled on the selected host.</p>}</div></Dialog>}
  </>;
}
