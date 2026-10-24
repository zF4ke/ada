import { build } from 'esbuild';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';

const events = () => ({ defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } });
const fixture = { closeCalls: 0, failClose: true, messages: [], exited: false, windows: [] };
class Window extends EventEmitter {
  constructor() { super(); this.destroyed = false; this.shown = false; this.webContents = new EventEmitter(); this.webContents.setWindowOpenHandler = () => {}; fixture.windows.push(this); }
  close() { const event = events(); this.emit('close', event); if (!event.defaultPrevented) this.destroy(); }
  destroy() { this.destroyed = true; this.emit('closed'); app.emit('window-all-closed'); }
  isDestroyed() { return this.destroyed; }
  isMinimized() { assert.equal(this.destroyed, false); return false; }
  restore() {}
  show() { assert.equal(this.destroyed, false); this.shown = true; }
  focus() { assert.equal(this.destroyed, false); }
  async loadURL() {}
}
const app = new EventEmitter();
Object.assign(app, { isPackaged: false, whenReady: async () => {}, quit() {
  const event = events(); app.emit('before-quit', event);
  if (!event.defaultPrevented) { fixture.exited = true; for (const view of fixture.windows) view.destroyed = true; }
} });
fixture.electron = { app, BrowserWindow: Window, dialog: { showErrorBox: (...args) => fixture.messages.push(args) }, ipcMain: { handle() {} }, Menu: { setApplicationMenu() {} }, protocol: { handle() {} }, session: { defaultSession: { setPermissionRequestHandler() {} } }, net: {}, shell: {} };
const replacements = {
  electron: 'export const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, session, net, shell } = globalThis.fixture.electron;',
  './connection.ts': 'export const ensureServer = async () => ({ port: 1234, token: "fixture" });',
  './installation.ts': 'export const readInstallation = async () => ({ components: { server: true }, serverPaused: false });',
  './management.ts': 'export const registerManagement = () => {};',
  './manager-launch.ts': 'export const serveManagerWindow = async () => () => {};',
  '../../server/src/devices/tailscale.ts': 'export const discoverTailscale = async () => ({});',
  '../../server/src/build-identity.ts': 'export const buildIdentity = { version: "fixture" };',
  './thread-history.ts': 'export const registerThreadHistory = () => {};',
  './plugin-management.ts': `export const registerPluginManagement = async () => ({ close: async () => { globalThis.fixture.closeCalls++; if (globalThis.fixture.failClose) throw Error('Synthetic cleanup failure'); } });`,
};
const result = await build({ entryPoints: ['apps/desktop/src/server-manager.ts'], bundle: true, write: false, platform: 'node', format: 'cjs', plugins: [{ name: 'manager-lifecycle-fixture', setup(context) {
  context.onResolve({ filter: /.*/ }, args => Object.hasOwn(replacements, args.path) ? { path: args.path, namespace: 'fixture' } : undefined);
  context.onLoad({ filter: /.*/, namespace: 'fixture' }, args => ({ contents: replacements[args.path], loader: 'js' }));
} }] });
const module = { exports: {} };
runInNewContext(result.outputFiles[0].text, { module, exports: module.exports, fixture, require: createRequire(import.meta.url), __dirname: resolve('artifacts/manager-lifecycle-fixture'), process: { env: { ADA_NODE_PATH: 'fixture-node' }, resourcesPath: '', }, console: { ...console, error() {} }, fetch });
await module.exports.openServerManager('fixture-home');
const view = fixture.windows[0]; view.close();
await new Promise(resolve => setImmediate(resolve));
assert.equal(fixture.closeCalls, 1); assert.equal(fixture.exited, false); assert.equal(view.isDestroyed(), false);
assert.equal(fixture.messages.length, 1); assert.match(fixture.messages[0][1], /close the manager again/);
assert.equal(view.shown, true);
app.emit('second-instance');
fixture.failClose = false; view.close();
await new Promise(resolve => setImmediate(resolve));
assert.equal(fixture.closeCalls, 2); assert.equal(fixture.exited, true);
console.log('PASS: failed manager plugin cleanup keeps its window usable, second-instance safe and close retry available. Fake Electron only.');
