import { build } from 'esbuild';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const evidence = resolve('artifacts/desktop-audit-ui'); await mkdir(evidence, { recursive: true });
const bundle = await build({ stdin: { contents: `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Costs } from './apps/desktop/src/renderer/costs.tsx';
import { ServerManager } from './apps/desktop/src/renderer/devices.tsx';
import './apps/desktop/src/renderer/style.css';
import './apps/desktop/src/renderer/models.css';
crypto.randomUUID ??= () => '00000000-0000-4000-8000-000000000000';
window.fixture = { mode: 'costs', failCosts: false, usd: 12, paused: false, pluginReads: [], saves: [] };
const interval = window.setInterval;
window.setInterval = (callback, delay, ...args) => delay === 5000 ? (window.fixture.refreshCosts = callback, -5000) : interval(callback, delay, ...args);
const reference = { id: 'example.manager', version: '1.0.0', digest: 'a'.repeat(64) };
const settings = { id: 'account', title: 'Example connection', stateAction: 'state', fields: [{ id: 'name', label: 'Account name', type: 'text' }], actions: [{ id: 'save', label: 'Save account' }] };
const item = { reference, manifest: { id: reference.id, name: 'Manager example', description: 'Synthetic integration', hosts: ['server'], grants: [], contributes: { settings: [settings] } }, receipt: { origin: { kind: 'local' } } };
const devices = { local: { id: 'fixture', name: 'Fixture PC', host: '100.64.0.1', port: 1234, role: 'server', version: '1' }, enabled: true, listening: true, tailscale: true, knowledge: { records: 0, revisions: 0, assets: 0, assetBytes: 0, sequence: 0 }, database: null, peers: [], discovered: [], conflicts: [] };
window.ada = {
 onNavigation: () => () => {}, subscribe: () => () => {}, state: async () => { throw Error('No handler registered for ada:state'); },
 devices: async () => devices, management: async () => ({ components: { server: true, client: false }, serverRunning: true, clientAtLogin: false, serverAtLogin: false }),
 plugins: async host => {
  window.fixture.pluginReads.push(host);
  if (host === 'server' && window.fixture.paused) throw Error('Start Ada Server to manage its plugins.');
  return { host: { kind: host, id: 'fixture-' + host, local: true }, state: { format: 1, active: { generation: 1, releaseDigest: 'b'.repeat(64), packages: host === 'server' ? [{ package: reference, enabled: true, grants: [], grantRevision: 1 }] : [] }, pending: null }, installed: host === 'server' ? [item] : [], errors: [], jobs: [] };
 },
 theme: async () => ({ selection: null, theme: null }), dataSecurity: async () => ({ phase: 'encrypted', recoveryAvailable: true }),
 pluginCommand: async command => { window.fixture.saves.push(command); return { outcome: 'succeeded', released: true, value: { name: command.arguments.name ?? 'Saved account' } }; },
 costs: async () => {
  if (window.fixture.failCosts) throw Error('Synthetic connection failure');
  if (window.fixture.holdCosts) await new Promise(resolve => { window.fixture.releaseCosts = resolve; });
  const total = { usd: window.fixture.usd, requests: 1, known: 1, pending: 0, unknown: 0, subscription: 0, unsupported: 0, conflicts: 0 };
  return { observedAt: new Date(0).toISOString(), since: new Date(0).toISOString(), dayStart: new Date(0).toISOString(), today: total, total, models: [], recent: [] };
 }
};
function Fixture() { const [mode, changeMode] = useState('costs'), [epoch, changeEpoch] = useState(0); window.fixture.mode = changeMode; window.fixture.epoch = changeEpoch; return mode === 'costs' ? <Costs connectionEpoch={epoch} /> : <ServerManager />; }
createRoot(document.getElementById('root')).render(<Fixture />);
`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, outfile: 'desktop-audit-ui.js', platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.svg': 'dataurl', '.png': 'dataurl' }, plugins: [{ name: 'empty-compiled-manager', setup(context) {
  context.onResolve({ filter: /^ada:compiled-plugin-contributions$/ }, () => ({ path: 'empty', namespace: 'audit-fixture' }));
  context.onLoad({ filter: /.*/, namespace: 'audit-fixture' }, () => ({ contents: 'export const compiledPlugins=[];', loader: 'js' }));
} }] });
const browser = await chromium.launch({ headless: true, ...(process.env.ADA_BROWSER_EXECUTABLE ? { executablePath: resolve(process.env.ADA_BROWSER_EXECUTABLE) } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 900, height: 800 }, reducedMotion: 'reduce', locale: 'en-US' });
  page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<html><head></head><body><div id="root"></div></body></html>');
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text }); else await page.addScriptTag({ content: file.text });
  }
  await page.getByText('$12.00', { exact: true }).first().waitFor();
  await page.evaluate(async () => { window.fixture.failCosts = true; await window.fixture.refreshCosts(); });
  await page.getByText('Could not update costs.', { exact: true }).waitFor();
  assert.equal(await page.getByText('$12.00', { exact: true }).count(), 2, 'A failed refresh preserves both recorded totals.');
  await page.evaluate(() => { window.fixture.failCosts = false; window.fixture.usd = 14; });
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByText('$14.00', { exact: true }).first().waitFor();
  await page.evaluate(() => { window.fixture.holdCosts = true; window.fixture.epoch(1); });
  await page.getByText('Loading costs…', { exact: true }).waitFor();
  assert.equal(await page.getByText('$14.00', { exact: true }).count(), 0, 'The new server never inherits the previous totals.');
  await page.evaluate(() => { window.fixture.usd = 2; window.fixture.holdCosts = false; window.fixture.releaseCosts(); });
  await page.getByText('$2.00', { exact: true }).first().waitFor();
  await page.evaluate(() => window.fixture.mode('manager'));
  const nav = page.getByRole('navigation', { name: 'Server management', exact: true });
  await nav.getByRole('button', { name: 'Plugins', exact: true }).click();
  const library = page.getByRole('region', { name: 'Plugin library', exact: true });
  await library.getByRole('button', { name: 'Manager example', exact: true }).waitFor();
  await nav.getByRole('button', { name: 'Connections', exact: true }).click();
  await page.getByLabel('Account name', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Account name"]').value === 'Saved account');
  await page.getByLabel('Account name', { exact: true }).fill('Updated account');
  await page.getByRole('button', { name: 'Save account', exact: true }).click();
  await page.waitForFunction(() => window.fixture.saves.some(command => command.action === 'save' && command.arguments.name === 'Updated account'));
  for (const width of [740, 900]) {
    await page.setViewportSize({ width, height: 650 });
    await page.screenshot({ path: resolve(evidence, `connections-${width}.png`) });
    assert.equal(await page.locator('.manager-main').evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
    const typography = await page.getByLabel('Account name', { exact: true }).evaluate(element => { const style = getComputedStyle(element); return { font: style.fontFamily, size: style.fontSize }; });
    assert.match(typography.font, /Segoe UI/); assert.equal(typography.size, '13px');
    await nav.getByRole('button', { name: 'Plugins', exact: true }).click();
    await library.getByRole('button', { name: 'Manager example', exact: true }).waitFor();
    await page.screenshot({ path: resolve(evidence, `plugins-${width}.png`) });
    const findings = await new AxeBuilder({ page }).include('.server-manager').withTags(['wcag2a', 'wcag2aa']).setLegacyMode().analyze();
    assert.deepEqual(findings.violations.map(item => ({ id: item.id, targets: item.nodes.map(node => node.target) })), []);
    await nav.getByRole('button', { name: 'Connections', exact: true }).click();
    await page.getByLabel('Account name', { exact: true }).waitFor();
  }
  await page.evaluate(() => { window.fixture.paused = true; });
  await nav.getByRole('button', { name: 'Plugins', exact: true }).click();
  await page.getByRole('alert').filter({ hasText: 'Start Ada Server to manage its plugins.' }).waitFor();
  await library.getByRole('tab', { name: 'This PC', exact: true }).click();
  await library.getByText('No plugins in this category.', { exact: true }).waitFor();
  assert.ok(await page.evaluate(() => window.fixture.pluginReads.includes('desktop')));
  assert.deepEqual(errors, []);
  console.log('PASS: costs retain totals on failed refresh and clear across servers; server manager exposes plugin library and settings, keeps This PC available while stopped, and fits 740/900px. Fake renderer only.');
} finally { await browser.close(); }
