import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

const evidence = resolve(process.env.ADA_SETTINGS_SCREENSHOTS || 'artifacts/plugin-settings');
await mkdir(evidence, { recursive: true });
const bundle = await build({ stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { PluginContributionView } from './apps/desktop/src/renderer/plugin-host.tsx';
import './apps/desktop/src/renderer/style.css';
import './apps/desktop/src/renderer/models.css';
import './apps/desktop/src/renderer/plugin-library.css';
crypto.randomUUID ??= () => '00000000-0000-4000-8000-000000000000';
const reference = { id: 'example.settings', version: '1.0.0', digest: 'a'.repeat(64) };
const settings = { id: 'settings', title: 'Example settings', stateAction: 'state', fields: [
 { id: 'limit', label: 'Limit', type: 'number' }, { id: 'zero', label: 'Zero', type: 'number' },
 { id: 'name', label: 'Name', type: 'text' }, { id: 'enabled', label: 'Enabled', type: 'boolean' },
 { id: 'choice', label: 'Choice', type: 'select', options: [{ value: 'a', label: 'Choice A' }, { value: 'b', label: 'Choice B' }] },
 { id: 'secret', label: 'Secret', type: 'secret' }
], actions: [{ id: 'save', label: 'Save settings' }] };
window.fixture = { fail: false, saves: [], stored: { limit: 42, zero: 0, name: 'Saved name', enabled: true, choice: 'b', secret: 'never-show-this' } };
window.ada = { onNavigation: () => () => {}, pluginCommand: async command => {
 if (command.action === 'state') return { outcome: 'succeeded', released: true, value: window.fixture.stored };
 window.fixture.saves.push(command.arguments);
 if (window.fixture.fail) return { outcome: 'failed', released: true, value: { error: 'Synthetic save failure' } };
 window.fixture.stored = { ...window.fixture.stored, ...command.arguments };
 return { outcome: 'succeeded', released: true, value: window.fixture.stored };
} };
createRoot(document.getElementById('root')).render(<div style={{ padding: 24 }}><PluginContributionView item={{ reference, manifest: { name: 'Example', contributes: { settings: [settings] } } }} binding={{ package: reference, generation: 1, grantRevision: 1, releaseDigest: 'b'.repeat(64) }} hostId="settings-fixture" settings={settings} manage={() => {}} /></div>);
`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, outfile: 'plugin-settings.js', platform: 'browser', format: 'iife', jsx: 'automatic', plugins: [{ name: 'empty-compiled-settings', setup(context) {
  context.onResolve({ filter: /^ada:compiled-plugin-contributions$/ }, () => ({ path: 'empty', namespace: 'settings-fixture' }));
  context.onLoad({ filter: /.*/, namespace: 'settings-fixture' }, () => ({ contents: 'export const compiledPlugins=[];', loader: 'js' }));
} }] });
const browser = await chromium.launch({ headless: true, ...(process.env.ADA_BROWSER_EXECUTABLE ? { executablePath: resolve(process.env.ADA_BROWSER_EXECUTABLE) } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 760, height: 900 }, reducedMotion: 'reduce' });
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.setContent('<html><head></head><body><div id="root"></div></body></html>');
  for (const file of bundle.outputFiles) {
    if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
    else await page.addScriptTag({ content: file.text });
  }
  await page.getByLabel('Name', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('input[aria-label="Name"]').value === 'Saved name');
  assert.equal(await page.getByLabel('Limit', { exact: true }).inputValue(), '42');
  assert.equal(await page.getByLabel('Zero', { exact: true }).inputValue(), '0');
  assert.equal(await page.getByRole('switch', { name: 'Enabled', exact: true }).isChecked(), true);
  assert.match(await page.getByRole('combobox', { name: 'Choice', exact: true }).textContent(), /Choice B/);
  assert.equal(await page.getByLabel('Secret', { exact: true }).inputValue(), '');
  await page.getByLabel('Limit', { exact: true }).fill('17');
  await page.getByLabel('Name', { exact: true }).fill('Unsaved name');
  await page.getByLabel('Secret', { exact: true }).fill('unsaved-secret');
  await page.evaluate(() => { window.fixture.fail = true; });
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
  await page.getByText('Synthetic save failure', { exact: true }).waitFor();
  assert.equal(await page.getByLabel('Limit', { exact: true }).inputValue(), '17');
  assert.equal(await page.getByLabel('Name', { exact: true }).inputValue(), 'Unsaved name');
  assert.equal(await page.getByLabel('Secret', { exact: true }).inputValue(), 'unsaved-secret');
  await page.evaluate(() => { window.fixture.fail = false; });
  await page.getByRole('button', { name: 'Save settings', exact: true }).click();
  await page.waitForFunction(() => window.fixture.saves.length === 2 && document.querySelector('input[aria-label="Secret"]').value === '');
  assert.deepEqual(await page.evaluate(() => window.fixture.saves[1]), { limit: 17, name: 'Unsaved name', secret: 'unsaved-secret' });
  for (const width of [460, 760]) {
    await page.setViewportSize({ width, height: 900 });
    assert.equal(await page.locator('section').evaluate(element => element.scrollWidth > element.clientWidth + 1), false);
    const typography = await page.getByLabel('Limit', { exact: true }).evaluate(element => { const style = getComputedStyle(element); return { family: style.fontFamily, size: style.fontSize, lineHeight: style.lineHeight }; });
    assert.match(typography.family, /Segoe UI/); assert.equal(typography.size, '14px');
    await page.screenshot({ path: resolve(evidence, `settings-${width}.png`) });
  }
  assert.deepEqual(errors, []);
  console.log('PASS: numeric values including zero, saved field types, secret blanking, failed-save drafts, numeric submission and 460/760px layout. Fake renderer only.');
} finally { await browser.close(); }
