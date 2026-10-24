import { useEffect, useRef, useState } from 'react';
import type { DesktopState, DesktopBridge } from '../../../../packages/protocol/src/index.ts';
import type { ToolkitApplication, ToolkitCommand } from '../../../../packages/protocol/src/toolkit.ts';
import { Disclosure } from './design-system/disclosure.tsx';
import { Icon, IconButton, InlineNotice } from './design-system/components.tsx';
import { SelectField } from './design-system/select.tsx';
import { ToolkitData, fieldLabel } from './toolkit-data.tsx';
import { ToolkitForm } from './toolkit-form.tsx';
import { ToolkitView } from './toolkit-view.tsx';
import './toolkit.css';
import { ExternalProjects } from './external-projects.tsx';
import { PluginApplications } from './plugin-applications.tsx';

export type ApplicationBridge = Pick<DesktopBridge, 'runToolkit' | 'navigate' | 'toolkitView' | 'closeToolkitView'>;
export function Application({ application, state, bridge = window.ada, floating = false }: { application: ToolkitApplication; state: DesktopState; bridge?: ApplicationBridge; floating?: boolean }) {
  const [selected, setSelected] = useState(application.actions[0]?.name ?? ''), [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const action = application.actions.find(item => item.name === selected);
  const pending = state.local.toolkit?.filter(item => item.command.action.application === application.application);
  const tasks = state.snapshot.tasks?.filter(task => (task.continuation as { directToolkit?: { application: string } } | null)?.directToolkit?.application === application.application) ?? [];
  const active = tasks.find(task => !['completed', 'failed', 'stopped'].includes(task.status));
  const busy = sending || Boolean(active) || Boolean(pending?.some(item => !item.error));
  const latest = tasks.at(-1), failed = latest?.status === 'failed';
  const operation = latest ? { id: latest.id, status: latest.status, result: (latest.continuation as { result?: unknown } | null)?.result } : undefined;
  async function runAction(name: string, input: unknown, id: string = crypto.randomUUID(), revision = application.revision) {
    if (!application.actions.some(action => action.name === name) || busy || submitting.current) throw new Error('Wait for the current action to finish.');
    const command: ToolkitCommand = { commandId: id, action: { application: application.application, releaseId: application.releaseId, expectedRevision: revision, action: name, input } };
    submitting.current = true;
    setSending(true); try { await bridge.runToolkit(command); } finally { submitting.current = false; setSending(false); }
  }
  const [pinError, setPinError] = useState<string>();
  return <section className="toolkit-application"><div className="toolkit-intro"><p className="toolkit-purpose">{application.purpose}</p>
    {!floating && <IconButton icon="window" label={`Open ${application.name} in a window`} onClick={() => { void window.ada.pinApplication(application.application).catch(() => setPinError('Could not open the app window.')); }} />}</div>
    {pinError && <InlineNotice tone="danger">{pinError}</InlineNotice>}
    {application.hasView ? <><ToolkitView key={application.releaseId} application={application} busy={busy} operation={operation} run={runAction} bridge={bridge} /><Disclosure title="Data"><ToolkitData value={application.state} /></Disclosure></> : <ToolkitData value={application.state} />}
    {application.actions.length > 0 && <section className="toolkit-actions" aria-label="App actions"><h3>Actions</h3>
      <SelectField label="Action" icon="spark" value={selected} options={application.actions.map(item => ({ value: item.name, label: fieldLabel(item.name) }))} onChange={setSelected} disabled={busy} />
      {action && <ToolkitForm key={`${application.releaseId}/${selected}`} schema={action.input} label={fieldLabel(action.name)} busy={busy} run={input => runAction(action.name, input)} />}
    </section>}
    {busy && <p className="toolkit-status" role="status"><Icon name="clock" />{active ? 'Running' : 'Waiting to send'}<button className="toolkit-secondary" onClick={() => void bridge.navigate('tasks')}>View task</button></p>}
    {!busy && failed && <InlineNotice tone="danger">The action did not complete. <button onClick={() => void bridge.navigate('tasks')}>View task</button></InlineNotice>}
    {pending?.find(item => item.error) && <InlineNotice tone="danger">{pending.find(item => item.error)!.error}</InlineNotice>}
  </section>;
}

export function Toolkit({ state }: { state: DesktopState }) {
  const [applications, setApplications] = useState<ToolkitApplication[]>(), [error, setError] = useState<string>(), [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let current = true;
    void window.ada.toolkit().then(value => { if (current) { setApplications(value); setError(undefined); } }).catch(() => { if (current) setError('Could not load your apps.'); });
    return () => { current = false; };
  }, [state.snapshot.sequence, refresh]);
  return <div className="toolkit-content"><header><h2>Apps</h2><IconButton label="Refresh apps" icon="refresh" onClick={() => setRefresh(value => value + 1)} /></header>
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    {!applications && !error && <p className="toolkit-muted" role="status">Loading apps…</p>}

    <ExternalProjects refresh={refresh} />
    <PluginApplications />
    {applications?.map(application => <Disclosure key={application.application} title={<span className="toolkit-name"><Icon name="group" />{application.name}</span>}><Application application={application} state={state} /></Disclosure>)}
  </div>;
}
