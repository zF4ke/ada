import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import type { DevicesState, DevicesCommand, SyncPeer, ManagementState } from '../../../../packages/protocol/src/devices.ts';
import { ViewTitle, Icon, IconButton, InlineNotice, TextButton, type IconName } from './design-system/components.tsx';
import { SelectField } from './design-system/select.tsx';
import { Panel } from './design-system/panel.tsx';
import { Disclosure } from './design-system/disclosure.tsx';
import { Dialog } from './design-system/dialog.tsx';
import './devices.css';
import { openModelSettings } from './model-settings-events.ts';
import adaLogo from '../../assets/ada.svg';
import { DataSecuritySettings } from './data-security-settings.tsx';
import { DeviceSyncProgress } from './device-sync-progress.tsx';
import { PluginLibrary } from './plugin-library.tsx';
import { RecoveryUpdates } from './recovery-updates.tsx';

const roles = { 'client-server': 'Client and server', server: 'Server', client: 'Client' };
const statuses = { ready: 'Connected', syncing: 'Syncing', paused: 'Paused', offline: 'Offline', error: 'Waiting to reconnect' };
const statusIcons: Record<SyncPeer['state'], IconName> = { ready: 'check', syncing: 'refresh', paused: 'pause', offline: 'clock', error: 'alert' };
function DeviceStatus({ state, children }: { state: SyncPeer['state']; children?: ReactNode }) {
  return <span className={`device-status ${state}`}><Icon name={statusIcons[state]} />{children ?? statuses[state]}</span>;
}
const count = (value: number) => new Intl.NumberFormat().format(value);
function bytes(value: number) { return value < 1024 * 1024 ? `${Math.round(value / 1024)} KB` : value < 1024 ** 3 ? `${(value / 1024 ** 2).toFixed(1)} MB` : `${(value / 1024 ** 3).toFixed(1)} GB`; }
function ago(value?: string) {
  if (!value) return 'Not synced yet';
  const seconds = Math.max(0, (Date.now() - Date.parse(value)) / 1000);
  return seconds < 60 ? 'Just now' : seconds < 3600 ? `${Math.floor(seconds / 60)} min ago` : seconds < 86400 ? `${Math.floor(seconds / 3600)} hr ago` : new Date(value).toLocaleDateString();
}
function Toggle({ checked, label, disabled, onChange }: { checked: boolean; label: string; disabled?: boolean; onChange(value: boolean): void }) {
  return <button type="button" className="device-toggle" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}><span /></button>;
}

export function DevicesView({ compact = false, section = 'network' }: { compact?: boolean; section?: 'network' | 'knowledge' | 'settings' }) {
  const [state, setState] = useState<DevicesState>();
  const [management, setManagement] = useState<ManagementState>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [pairing, setPairing] = useState(false);
  const [code, setCode] = useState('');
  const [invitation, setInvitation] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState<string>();
  const [syncingPeers, setSyncingPeers] = useState<string[]>();
  const [homeAction, setHomeAction] = useState<'export' | 'import' | 'cancel'>();
  const [homePassword, setHomePassword] = useState('');
  useEffect(() => { setHomePassword(''); setError(undefined); }, [homeAction]);
  const [transferMessage, setTransferMessage] = useState<string>();
  const [openingManager, setOpeningManager] = useState(false);
  const [managerError, setManagerError] = useState<string>();
  const alive = useRef(true);
  const loading = useRef(false);
  const revision = useRef(0);
  async function refresh() {
    if (loading.current) return;
    loading.current = true;
    const current = revision.current;
    try { const next = await window.ada.devices(); if (alive.current && current === revision.current) { setState(next); setError(undefined); } }
    catch (error) { if (alive.current && !state) setError(error instanceof Error ? error.message : 'Could not load devices.'); }
    finally { loading.current = false; }
  }
  useEffect(() => {
    alive.current = true; void refresh();
    void window.ada.management().then(value => { if (alive.current) setManagement(value); }).catch(() => {});
    let polls = 0;
    const timer = setInterval(() => { void refresh(); if (++polls % 3 === 0) void window.ada.management().then(value => { if (alive.current) setManagement(value); }).catch(() => {}); }, 1000);
    return () => { alive.current = false; clearInterval(timer); };
  }, []);
  async function command(value: DevicesCommand) {
    if (busy) return;
    setBusy(true); setError(undefined); revision.current++;
    if (value.action === 'refresh') setRefreshing(true);
    try {
      const next = await window.ada.deviceCommand(value);
      if (!alive.current) return;
      if ('code' in next) { setInvitation(next.code); setCopied(false); }
      else { setState(next); if (value.action === 'pair') { setPairing(false); setCode(''); setInvitation(undefined); } }
      if (value.action === 'refresh') { const nextManagement = await window.ada.management(); if (alive.current) setManagement(nextManagement); }
    } catch (error) { if (alive.current) setError(error instanceof Error ? error.message : 'Could not update devices.'); }
    finally { if (alive.current) { setBusy(false); setRefreshing(false); } }
  }
  async function settings(key: 'clientAtLogin' | 'serverAtLogin', value: boolean) {
    if (!management) return;
    setBusy(true);
    try { const next = { clientAtLogin: management.clientAtLogin, serverAtLogin: management.serverAtLogin, [key]: value }; await window.ada.configureManagement(next); setManagement({ ...management, ...next }); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not save startup settings.'); }
    finally { setBusy(false); }
  }
  function peerSettings(peer: SyncPeer, enabled: boolean, intervalSeconds: number) { void command({ action: 'configure', id: peer.id, enabled, intervalSeconds }); }
  async function power(running: boolean) {
    setBusy(true); setError(undefined);
    try { await window.ada.serverPower(running); setManagement(await window.ada.management()); await refresh(); }
    catch (error) { setError(error instanceof Error ? error.message : 'Could not change the server state.'); }
    finally { setBusy(false); }
  }
  async function transferHome() {
    if (!homeAction || busy) return;
    setBusy(true); setError(undefined); setTransferMessage(undefined);
    try {
      const result = await window.ada.transferHome(homeAction, homePassword || undefined);
      if (result) setTransferMessage(result.message);
      setManagement(await window.ada.management()); setHomeAction(undefined);
    } catch (error) { setError(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : 'Could not move this server.'); }
    finally { setHomePassword(''); setBusy(false); }
  }
  async function openManager() {
    if (openingManager) return;
    setOpeningManager(true); setManagerError(undefined);
    try { await window.ada.openServerManager(); }
    catch (error) { if (alive.current) setManagerError(error instanceof Error ? error.message : 'Could not open Ada Server manager.'); }
    finally { if (alive.current) setOpeningManager(false); }
  }
  const showNetwork = compact || section === 'network';
  const showKnowledge = compact || section === 'knowledge';
  const showSettings = compact || section === 'settings';
  return <div className={`devices-content ${compact ? 'devices-compact' : ''}`}>
    {compact && <><header className="devices-compact-heading view-heading"><ViewTitle icon="devices">Devices</ViewTitle>{state && state.local.role !== 'client' && <TextButton icon="server" className="devices-manager-link" disabled={openingManager} aria-busy={openingManager} onClick={() => void openManager()}>{openingManager ? 'Opening…' : 'Open server manager'}</TextButton>}</header><p className="devices-view-description">Knowledge across your PCs.</p></>}
    {managerError && <InlineNotice tone="danger">{managerError}</InlineNotice>}
    {!state && !error && <div className="device-loading" role="status"><Icon name="devices" /><span>Finding your devices…</span></div>}
    {error && !homeAction && <InlineNotice tone="danger">{error}</InlineNotice>}
    {state && <>
      {showNetwork && <>
        {!compact && <header className="devices-page-heading"><h1>Your network</h1><TextButton icon="plus" disabled={busy || (state.local.role === 'client' ? !state.tailscale : !state.listening)} onClick={() => setPairing(!pairing)}>Connect a device</TextButton></header>}
        <section className="device-local" aria-label="This device">
          <div className="device-identity"><Icon name={state.local.role === 'client' ? 'laptop' : 'server'} /><div><span className="device-eyebrow">This PC</span><h2>{state.local.name}</h2><div className="device-address"><span>{roles[state.local.role]}</span><code>{state.local.host || 'Tailscale not connected'}</code></div></div></div>
          <DeviceStatus state={management?.components.server && !management.serverRunning ? 'paused' : state.local.role === 'client' ? state.tailscale ? 'ready' : 'offline' : state.listening ? 'ready' : 'offline'}>{management?.components.server && !management.serverRunning ? 'Stopped' : state.local.role === 'client' ? state.tailscale ? 'Available' : 'Offline' : state.listening ? 'Available' : 'Local only'}</DeviceStatus>
          {!(management?.components.server && !management.serverRunning) && <div className="device-stats"><div><strong>{count(state.knowledge.records)}</strong><span>Memories</span></div><div><strong>{count(state.knowledge.assets)}</strong><span>Files</span></div><div className="device-database-size" title="SQLite database including its active write-ahead log and shared-memory file. Attachments, checkpoints and workspaces are separate."><strong>{state.database ? bytes(state.database.totalBytes) : 'Unavailable'}</strong><span>Database</span></div><div><strong>{state.local.version}</strong><span>Server version</span></div></div>}
        </section>
        {state.error && <InlineNotice>{state.error}</InlineNotice>}
        {!state.tailscale && <InlineNotice>Connect Tailscale on this PC to link your other devices.</InlineNotice>}
        <div className="devices-section-heading"><h2>Connected devices <span>{state.peers.length}</span></h2><div>{compact && <IconButton icon="plus" label="Connect a device" disabled={busy || (state.local.role === 'client' ? !state.tailscale : !state.listening)} onClick={() => setPairing(!pairing)} />}{state.local.role !== 'client' && state.peers.some(peer => peer.role !== 'client') && <TextButton icon="connections" disabled={busy || !state.listening} onClick={() => setSyncingPeers(state.peers.filter(peer => peer.role !== 'client').map(peer => peer.id))}>Sync all</TextButton>}<IconButton icon="refresh" label={refreshing ? 'Refreshing devices' : 'Refresh devices'} className={refreshing ? 'device-refreshing' : ''} aria-busy={refreshing} disabled={busy} onClick={() => void command({ action: 'refresh' })} /></div></div>
        <AnimatePresence>{pairing && <Panel className="device-pairing"><div className="device-pairing-heading"><h3>Connect another PC</h3><IconButton icon="close" label="Close connection form" onClick={() => { setPairing(false); setInvitation(undefined); }} /></div><p>Open Ada’s Devices view on the other PC. Create a code there and paste it here.</p>
          <form onSubmit={event => { event.preventDefault(); void command({ action: 'pair', code: code.trim() }); }}><label className="sr-only" htmlFor="device-code">Connection code</label><input id="device-code" value={code} onChange={event => setCode(event.target.value)} autoComplete="off" spellCheck={false} placeholder="Paste connection code" /><TextButton icon="connections" disabled={busy || !code.trim()} type="submit">Connect</TextButton></form>
          {state.local.role !== 'client' && <div className="device-invitation"><span>Or create a code for this PC</span><TextButton icon={invitation ? copied ? 'check' : 'copy' : 'key'} disabled={busy} onClick={() => { if (invitation) void navigator.clipboard.writeText(invitation).then(() => setCopied(true)).catch(() => setError('Could not copy the code. Select it below and copy it.')); else void command({ action: 'invite' }); }}>{invitation ? copied ? 'Copied' : 'Copy code' : 'Create code'}</TextButton></div>}
          {invitation && <><label className="sr-only" htmlFor="invite-code">This PC’s connection code</label><input id="invite-code" className="invitation-code" readOnly value={invitation} onFocus={event => event.target.select()} /><small>Expires in 10 minutes. Connects one device.</small></>}
        </Panel>}</AnimatePresence>
        <div className="device-list">{state.peers.map(peer => <section key={peer.id} className="device-peer" data-open={expanded === peer.id}>
          <button className="device-peer-summary" onClick={() => setExpanded(expanded === peer.id ? undefined : peer.id)} aria-expanded={expanded === peer.id}><Icon name={peer.role === 'client' ? 'laptop' : 'server'} /><span className="device-peer-name"><strong>{peer.name}</strong><span className="device-address"><span>{roles[peer.role]}</span><code>{peer.host}</code></span></span><DeviceStatus state={peer.state} /><span className="device-peer-receipt"><span>{peer.role === 'client' ? `Seen ${ago(peer.lastSeen).toLowerCase()}` : peer.lastSynced ? `Last sync ${ago(peer.lastSynced).toLowerCase()}` : 'Not synced yet'}</span>{peer.role !== 'client' && <span>{peer.knowledge ? `${count(peer.knowledge.records)} memories` : 'Awaiting first sync'}</span>}</span><Icon name="chevron" /></button>
          <DeviceSyncProgress progress={peer.progress} peer={peer.name} />
          <AnimatePresence>{expanded === peer.id && <Panel className="device-peer-details">
            {peer.role !== 'client' && state.local.role !== 'client' && <><div className="device-setting"><div><h3>Automatic sync</h3><p>Changes catch up when both PCs are online.</p></div><Toggle label={`Automatic sync with ${peer.name}`} checked={peer.enabled} disabled={busy} onChange={enabled => peerSettings(peer, enabled, peer.intervalSeconds)} /></div>
              <SelectField label="Sync frequency" icon="clock" value={String(peer.intervalSeconds)} options={[{ value: '30', label: 'Every 30 seconds' }, { value: '60', label: 'Every minute' }, { value: '300', label: 'Every 5 minutes' }, { value: '900', label: 'Every 15 minutes' }, { value: '3600', label: 'Every hour' }]} disabled={busy} onChange={value => peerSettings(peer, peer.enabled, Number(value))} />
              {peer.error && <InlineNotice tone="danger">{peer.error} Ada will try again automatically.</InlineNotice>}</>}
            <div className="device-peer-actions"><small>Version {peer.version}</small>{peer.role !== 'client' && state.local.role !== 'client' && <TextButton icon="connections" disabled={busy || peer.state === 'syncing'} onClick={() => setSyncingPeers([peer.id])}>Sync now</TextButton>}<TextButton icon="close" disabled={busy} onClick={() => void command({ action: 'remove', id: peer.id })}>Disconnect</TextButton></div>
          </Panel>}</AnimatePresence>
        </section>)}</div>
        {!state.peers.length && <div className="devices-empty"><Icon name="connections" /><div><h3>No paired devices</h3><p>Connect your laptop to share knowledge between PCs.</p></div></div>}
        {state.discovered.length > 0 && <Disclosure title={<><Icon name="devices" /> Other devices on Tailscale</>}><div className="discovered-devices">{state.discovered.map(device => <div key={device.host}><Icon name="laptop" /><span><strong>{device.name}</strong><small>{device.host}</small></span><DeviceStatus state={device.online ? 'ready' : 'offline'}>{device.online ? 'Available' : 'Offline'}</DeviceStatus></div>)}</div><p className="device-help">Connect a device using its Ada code. Tailscale devices may not have Ada installed.</p></Disclosure>}
      </>}
      {showKnowledge && <section className="device-knowledge">
        {!compact && <header className="devices-page-heading"><div><h1>Shared knowledge</h1><p>Keep what Ada learns available on every paired server.</p></div></header>}
        {!compact && <div className="knowledge-overview"><Icon name="connections" /><strong>{count(state.knowledge.records)}</strong><span>memories on this server</span><div><span>{count(state.knowledge.revisions)} revisions</span><span>{count(state.knowledge.assets)} files</span><span>{bytes(state.knowledge.assetBytes)} in attachments</span></div></div>}
        {state.conflicts.length > 0 && <><div className="devices-section-heading"><h2>Changes to review <span>{state.conflicts.length}</span></h2></div><p className="device-help">Both PCs edited these memories. Choose the version Ada should use; their history stays available.</p>{state.conflicts.map(conflict => <section className="device-conflict" key={conflict.recordId}><h3>{conflict.label}</h3>{conflict.revisions.map(value => <div key={value.revisionId}><span>{value.label}<small>{new Date(value.recordedAt).toLocaleString()}</small></span><TextButton icon="check" disabled={busy} onClick={() => void command({ action: 'resolve', recordId: conflict.recordId, revisionId: value.revisionId })}>Use this version</TextButton></div>)}</section>)}</>}
        {!compact && !state.conflicts.length && <p className="knowledge-current"><Icon name="check" />No conflicting changes.</p>}
        {!compact && <div className="knowledge-inclusions"><h2>What moves between PCs</h2><div><Icon name="connections" /><span><strong>Memory and relationships</strong><p>Sources, notes, experiences, links, and revision history.</p></span></div><div><Icon name="document" /><span><strong>Files and images</strong><p>Files move once and are checked before being added.</p></span></div><div><Icon name="checkpoint" /><span><strong>Deletions</strong><p>Deleted knowledge stays deleted when an offline PC reconnects.</p></span></div><p className="device-help">Tasks, model credentials, and machine settings stay on their own server.</p></div>}
      </section>}
      {showSettings && <section className="device-settings">
        {!compact && <header className="devices-page-heading"><div><h1>Settings</h1><p>Choose how Ada runs on this PC.</p></div></header>}
        <div className="device-setting"><div><h3>Device connections</h3><p>Allow paired PCs to connect over Tailscale.</p></div><Toggle label="Device connections" checked={state.enabled} disabled={busy} onChange={enabled => void command({ action: 'enable', enabled })} /></div>
        {management?.components.server && <div className="device-setting"><div><h3>Background server</h3><p>{management.serverRunning ? 'Running. Closing this window keeps tasks and sync active.' : 'Stopped. Tasks and sync will continue when you start it.'}</p></div><TextButton icon={management.serverRunning ? 'stop' : 'play'} disabled={busy} onClick={() => void power(!management.serverRunning)}>{management.serverRunning ? 'Stop server' : 'Start server'}</TextButton></div>}
        {management && <>{management.components.server && <div className="device-setting"><div><h3>Start server at login</h3><p>Keep tasks and sync running when the client is closed.</p></div><Toggle label="Start server at login" checked={management.serverAtLogin} disabled={busy} onChange={value => void settings('serverAtLogin', value)} /></div>}{management.components.client && <div className="device-setting"><div><h3>Start client at login</h3><p>Make Ada available from the tray.</p></div><Toggle label="Start client at login" checked={management.clientAtLogin} disabled={busy} onChange={value => void settings('clientAtLogin', value)} /></div>}
          {!compact && <div className="device-storage"><Icon name="group" /><div><h3>Data location</h3><p>{management.dataDirectory}</p></div><TextButton icon="arrow" onClick={() => void window.ada.revealData()}>Open folder</TextButton></div>}
        </>}
        {management?.serverRunning && <div className="device-setting"><div><h3>Provider connections</h3><p>{compact ? 'Manage provider accounts, model keys and web search.' : "Open Settings > AI providers in Ada to manage provider accounts."}</p></div>{compact && <TextButton icon="model" onClick={openModelSettings}>Open model settings</TextButton>}</div>}
        {!compact && management?.components.server && <section className="device-transfer" aria-labelledby="device-transfer-title">
          <h2 id="device-transfer-title">Move this server</h2>
          <p>Transfer memory, tasks, files, and history to a new PC. Use knowledge sync to keep two servers.</p>
          {transferMessage && <p role="status">{transferMessage}</p>}
          {management.homeTransfer?.direction === 'outgoing' ? <><p>This home was exported. Keep this server stopped after importing it on the other PC.</p><TextButton icon="close" disabled={busy} onClick={() => setHomeAction('cancel')}>Cancel move</TextButton></> :
            <><div className="device-transfer-actions"><TextButton icon="arrow" aria-describedby={management.serverRunning ? 'device-transfer-reason' : undefined} disabled={busy || management.serverRunning} onClick={() => setHomeAction('export')}>Export home</TextButton><TextButton icon="document" aria-describedby={management.serverRunning ? 'device-transfer-reason' : undefined} disabled={busy || management.serverRunning} onClick={() => setHomeAction('import')}>{management.homeTransfer?.phase === 'publishing' ? 'Finish import' : 'Import home'}</TextButton></div>{management.serverRunning && <p id="device-transfer-reason">Stop the background server to export or import.</p>}</>}
        </section>}
      </section>}
    </>}
    {!compact && showSettings && <DataSecuritySettings />}
    {syncingPeers && state && <Dialog title="Sync knowledge" onClose={() => setSyncingPeers(undefined)}>
      <p>Exchange knowledge with these servers.</p>
      <ul className="device-sync-targets">{state.peers.filter(peer => syncingPeers.includes(peer.id) && peer.role !== 'client').map(peer => <li key={peer.id}><Icon name="server" /><span>{peer.name}<code>{peer.host}</code></span></li>)}</ul>
      <p>Memories, files, and deletions sync. Tasks and account credentials stay on their own server.</p>
      <footer><TextButton onClick={() => setSyncingPeers(undefined)}>Cancel</TextButton><TextButton icon="connections" className="dialog-primary" disabled={busy || !state.listening || !state.peers.some(peer => syncingPeers.includes(peer.id) && peer.role !== 'client')} onClick={() => { const ids = state.peers.filter(peer => syncingPeers.includes(peer.id) && peer.role !== 'client').map(peer => peer.id); setSyncingPeers(undefined); void command({ action: 'sync', ids }); }}>Sync servers</TextButton></footer>
    </Dialog>}
    {homeAction && <Dialog title={homeAction === 'export' ? 'Export this server’s home' : homeAction === 'import' ? 'Import a server’s home' : 'Cancel this move'} closeDisabled={busy} onClose={() => setHomeAction(undefined)}>
      <p>{homeAction === 'export' ? 'Choose a folder outside Ada. The verified transfer includes private memory, task history, attached files, checkpoints, and source history. This server will stay stopped.' : homeAction === 'import' ? 'Choose the complete transfer folder on a new Ada server. Existing notes, tasks, or deletion history prevent replacement. Unfinished tasks and schedules arrive paused.' : 'Cancel only if you have not started the imported home elsewhere. Delete any transferred copies before restarting this PC.'}</p>
      {homeAction !== 'cancel' && (homeAction === 'import' || management?.encryptedHome) && <div className="data-security-form"><label>{homeAction === 'import' ? 'Master password, if the transfer is encrypted' : 'Master password'}<input type="password" autoComplete="current-password" value={homePassword} onChange={event => setHomePassword(event.target.value)} disabled={busy} maxLength={1024} /></label></div>}
      {homeAction === 'export' && management?.encryptedHome && <p>The transfer is encrypted, including its workspaces and source files. Use this master password on the new PC.</p>}
      {error && <InlineNotice tone="danger">{error}</InlineNotice>}
      {homeAction !== 'cancel' && <p>Model accounts and device connections need to be connected again on the new PC. Transfer the whole folder through Tailscale or a trusted drive.</p>}
      <footer><TextButton disabled={busy} onClick={() => setHomeAction(undefined)}>Back</TextButton><TextButton icon={busy ? 'clock' : homeAction === 'export' ? 'arrow' : homeAction === 'import' ? 'document' : 'close'} className="dialog-primary" disabled={busy} onClick={() => void transferHome()}>{busy ? 'Moving home…' : homeAction === 'export' ? 'Choose folder' : homeAction === 'import' ? 'Choose transfer' : 'Cancel move'}</TextButton></footer>
    </Dialog>}
  </div>;
}

export function ServerManager() {
  const [section, setSection] = useState<'network' | 'knowledge' | 'settings' | 'plugins' | 'recovery'>('network');
  const [updates, setUpdates] = useState(0);
  useEffect(() => {
    if (!window.ada.updates) return;
    let alive = true, revision = -1;
    const receive = (state: import('../../../../packages/protocol/src/updates.ts').UpdateState) => { if (alive && state.revision >= revision) { revision = state.revision; setUpdates(Number(Boolean(state.ada)) + state.plugins.length); } };
    const stop = window.ada.onUpdates(receive); void window.ada.updates().then(receive, () => undefined);
    return () => { alive = false; stop(); };
  }, []);
  return <main className="server-manager"><header className="manager-titlebar"><span className="manager-brand"><img src={adaLogo} alt="" /><span>Ada Server</span></span><div><IconButton icon="minimize" label="Minimize" onClick={() => void window.ada.minimize()} /><IconButton icon="close" label="Close server manager" onClick={() => void window.ada.hide()} /></div></header><div className="manager-layout"><aside className="manager-sidebar"><nav aria-label="Server management">{([{ id: 'network', title: 'Devices', icon: 'devices' }, { id: 'knowledge', title: 'Knowledge', icon: 'connections' }, { id: 'plugins', title: 'Plugins', icon: 'puzzle' }, { id: 'recovery', title: 'Recovery', icon: 'checkpoint' }, { id: 'settings', title: 'Settings', icon: 'settings' }] as const).map(item => <button key={item.id} aria-current={section === item.id ? 'page' : undefined} aria-description={item.id === 'recovery' && updates ? `${updates} updates available` : undefined} onClick={() => setSection(item.id)}><Icon name={item.icon} />{item.title}{item.id === 'recovery' && updates > 0 && <span className="manager-update-count" aria-hidden="true">{updates > 99 ? '99+' : updates}</span>}{section === item.id && <motion.span className="manager-nav-indicator" layoutId="manager-navigation" />}</button>)}</nav></aside><div className="manager-main"><AnimatePresence mode="wait"><Panel key={section}>{section === 'plugins' ? <div className="manager-plugins"><h2>Plugins</h2><PluginLibrary visible /></div> : section === 'recovery' ? <div className="manager-plugins"><RecoveryUpdates /></div> : <DevicesView section={section} />}</Panel></AnimatePresence></div></div></main>;
}
