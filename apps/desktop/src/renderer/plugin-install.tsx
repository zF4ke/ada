import { useState } from 'react';
import type { PluginManagementCommand } from '../../../../packages/protocol/src/plugins.ts';
import { Icon, InlineNotice, TextButton } from './design-system/components.tsx';
import { Dialog } from './design-system/dialog.tsx';
import { SelectField } from './design-system/select.tsx';
import type { PluginHost } from './plugin-library-state.ts';
export function InstallPlugin({ host, setHost, install, close }: { host: PluginHost; setHost(host: PluginHost): void; install(command: PluginManagementCommand): Promise<unknown>; close(): void }) {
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
    <SelectField label="Install in" value={host} disabled={busy} options={[{ value: 'server', label: 'Ada server', icon: 'server' }, { value: 'desktop', label: 'Desktop app', icon: 'laptop' }]} onChange={value => setHost(value as PluginHost)} /><div className="plugin-methods" role="tablist" aria-label="Plugin source">{([{ id: 'local', name: 'Folder', icon: 'group' }, { id: 'git', name: 'Git', icon: 'git-branch' }, { id: 'archive', name: 'Package', icon: 'document' }] as const).map(item => <button key={item.id} role="tab" aria-selected={method === item.id} disabled={busy} onClick={() => setMethod(item.id)}><Icon name={item.icon} />{item.name}</button>)}</div>
    {method === 'git' ? <div className="plugin-settings-fields"><label className="plugin-field"><span>Repository URL</span><input aria-label="Repository URL" placeholder="https://github.com/owner/plugin" value={url} onChange={event => setUrl(event.target.value)} autoComplete="off" spellCheck={false} /></label><label className="plugin-field"><span>Branch, tag or commit</span><input aria-label="Branch, tag or commit" placeholder="HEAD" value={ref} onChange={event => setRef(event.target.value)} autoComplete="off" spellCheck={false} /></label><p className="setting-detail">Ada records the exact commit it installs. The package stays disabled until you enable it.</p></div>
      : <p>Choose {method === 'local' ? 'a folder containing ada-plugin.json' : 'an .ada-plugin package'} {host === 'server' ? 'on the server PC' : 'on this PC'}.</p>}
    {error && <InlineNotice tone="danger">{error}</InlineNotice>}
    <div className="plugin-actions"><TextButton onClick={close} disabled={busy}>Cancel</TextButton><button className="plugin-primary" disabled={busy || method === 'git' && !url.trim()} onClick={() => void submit()}><Icon name={busy ? 'clock' : 'plus'} />{busy ? 'Accepting package…' : method === 'git' ? 'Install from Git' : 'Choose package'}</button></div>
  </div></Dialog>;
}

