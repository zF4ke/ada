import { app, BrowserWindow, ipcMain, Menu, net, protocol, session } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureServer } from './connection.ts';
import { readInstallation } from './installation.ts';
import { registerManagement } from './management.ts';
import { serveManagerWindow } from './manager-launch.ts';
import { discoverTailscale } from '../../server/src/devices/tailscale.ts';
import { buildIdentity } from '../../server/src/build-identity.ts';
import type { DevicesState } from '../../../packages/protocol/src/devices.ts';
import { registerThreadHistory } from './thread-history.ts';

export async function openServerManager(directory: string, headless = false) {
  await app.whenReady();
  if (!(await readInstallation(directory)).components.server) throw new Error('Ada Server is not installed on this PC. Choose Server in Setup.');
  const runtime = app.isPackaged ? join(process.resourcesPath, 'server') : join(__dirname, '..', 'server');
  const node = app.isPackaged ? join(runtime, 'node.exe') : process.env.ADA_NODE_PATH;
  const ui = __dirname;
  if (!node) throw new Error('Use npm start to select the development Node runtime.');
  const connection = () => ensureServer(directory, node, join(runtime, 'main.cjs'));
  if (headless) { await connection(); return; }
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  protocol.handle('ada', request => {
    const url = new URL(request.url);
    if (url.host !== 'app' || !['/index.html', '/renderer.js', '/renderer.css'].includes(url.pathname)) return new Response(null, { status: 404 });
    return net.fetch(pathToFileURL(join(ui, 'renderer', url.pathname.slice(1))).toString());
  });
  const view = new BrowserWindow({ width: 900, height: 650, minWidth: 740, minHeight: 540, show: false, frame: false, title: 'Ada Server', backgroundColor: '#08090a', icon: join(ui, 'assets', 'ada.ico'), webPreferences: { preload: join(ui, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
  const url = 'ada://app/index.html?server-manager';
  const guard = (event: Electron.IpcMainInvokeEvent) => { if (event.sender !== view.webContents || event.senderFrame !== view.webContents.mainFrame || event.senderFrame.url !== url) throw new Error('Invalid management sender.'); };
  let remembered: DevicesState | undefined;
  const request = async (command?: unknown) => {
    const installation = await readInstallation(directory);
    if (installation.serverPaused) {
      if (command && (command as { action?: unknown }).action !== 'refresh') throw new Error('Start the server before changing device connections.');
      const network = !remembered || command ? await discoverTailscale() : undefined;
      if (remembered) return { ...remembered, ...(network ? { local: { ...remembered.local, name: network.name, host: network.host ?? '' }, tailscale: Boolean(network.host), discovered: network.devices.filter(device => !remembered!.peers.some(peer => peer.host === device.host)) } : {}), listening: false, error: 'The server is stopped.', peers: remembered.peers.map(peer => ({ ...peer, state: 'offline' as const })) };
      if (!network) throw new Error('Device discovery is unavailable.');
      return { local: { id: 'stopped', name: network.name, host: network.host ?? '', port: 43127, role: installation.components.client ? 'client-server' : 'server', version: buildIdentity.version }, enabled: true, listening: false, tailscale: Boolean(network.host), knowledge: { records: 0, revisions: 0, assets: 0, assetBytes: 0, sequence: 0 }, database: null, peers: [], discovered: network.devices, conflicts: [], error: 'The server is stopped.' } satisfies DevicesState;
    }
    const target = await connection();
    const response = await fetch(`http://127.0.0.1:${target.port}/v1/devices`, { headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json' }, ...(command ? { method: 'POST', body: JSON.stringify(command) } : {}), signal: AbortSignal.timeout(20_000) });
    const value = await response.json() as { error?: string };
    if (!response.ok) throw new Error(value.error ?? 'Could not reach Ada Server.');
    if ('local' in value) remembered = value as DevicesState;
    return value;
  };
  ipcMain.handle('ada:devices', event => { guard(event); return request(); });
  registerThreadHistory(guard, async (path, payload) => {
    const target = await connection();
    const response = await fetch(`http://127.0.0.1:${target.port}/v1/thread-history${path}`, {
      headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json' },
      ...(payload === undefined ? {} : { method: 'POST', body: JSON.stringify(payload) }), signal: AbortSignal.timeout(20_000),
    });
    const value = await response.json() as { message?: string; error?: string };
    if (!response.ok) throw new Error(value.message ?? value.error ?? 'Conversation history is unavailable.');
    return value;
  });
  ipcMain.handle('ada:device-command', (event, command: unknown) => { guard(event); return request(command); });
  ipcMain.handle('ada:web-search', async (event, key?: string) => {
    guard(event); const target = await connection();
    const response = await fetch(`http://127.0.0.1:${target.port}/v1/models/search`, { headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json' },
      ...(key !== undefined ? { method: 'POST', body: JSON.stringify({ key }) } : {}), signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error('Search settings are unavailable.'); return response.json();
  });
  ipcMain.handle('ada:hide', event => { guard(event); view.close(); });
  ipcMain.handle('ada:google-calendar', async (event, input) => {
    guard(event); const { calendarConnection } = await import('./calendar-connection.ts');
    return calendarConnection(async value => {
      const target = await connection();
      const response = await fetch(`http://127.0.0.1:${target.port}/v1/models/calendar`, { headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json' }, ...(value ? { method: 'POST', body: JSON.stringify(value) } : {}), signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error('Calendar settings are unavailable.'); return response.json();
    }, input);
  });
  ipcMain.handle('ada:discord', async (event, input) => {
    guard(event); const target = await connection();
    const response = await fetch(`http://127.0.0.1:${target.port}/v1/models/discord`, { headers: { Authorization: `Bearer ${target.token}`, 'Content-Type': 'application/json' }, ...(input === undefined ? {} : { method: 'POST', body: JSON.stringify(input) }), signal: AbortSignal.timeout(30_000) });
    const value = await response.json() as { message?: string; error?: string };
    if (!response.ok) throw new Error(value.message ?? value.error ?? 'Discord connection is unavailable.');
    return value;
  });
  registerManagement(view, directory, guard);
  view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  view.webContents.on('will-navigate', event => event.preventDefault());
  view.on('ready-to-show', () => view.show());
  app.on('second-instance', () => { if (view.isMinimized()) view.restore(); view.show(); view.focus(); });
  app.on('window-all-closed', () => app.quit());
  await view.loadURL(url);
  const closeLaunchListener = await serveManagerWindow(directory, () => { if (view.isMinimized()) view.restore(); view.show(); view.focus(); });
  app.once('before-quit', closeLaunchListener);
}
