import { build } from 'esbuild';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
const screenshots = resolve(process.env.ADA_SETTINGS_SCREENSHOTS || 'tmp/settings-fixture');
await mkdir(screenshots, { recursive: true });

// Bundle a fake renderer in memory. No server, model or installed desktop is started.
const bundle = await build({ stdin: { contents: `
import React from 'react';
import { createRoot } from 'react-dom/client';
import { ModelPicker } from './apps/desktop/src/renderer/models.tsx';
import './apps/desktop/src/renderer/style.css';
const state = { configuration: { selected: 'openrouter/free', routes: [], localModels: [] }, catalog: [], embeddingMetadata: null, configured: false, liveVerified: [] };
let preferences = { muted: false, volume: 50, tasks: true, messages: true, taskSound: 'chime', messageSound: 'pulse' };
window.fixture = { fail: false, reads: 0, saves: [], errors: [], notes: [], gains: [], audioFail: false, audioNow: 0 };
window.AudioContext = class {
 get currentTime() { return window.fixture.audioNow; } destination = {};
 async resume() { if (window.fixture.audioFail) throw Error('Audio unavailable'); }
 createOscillator() { return { type: '', frequency: { value: 0 }, connect() {}, disconnect() {}, start() { window.fixture.notes.push(this.frequency.value); }, stop() {} }; }
 createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime(value) { window.fixture.gains.push(value); }, exponentialRampToValueAtTime() {} }, connect() {}, disconnect() {} }; }
};
window.ada = {
 state: async () => ({ connectionEpoch: 0, local: { navigationShortcuts: {} } }), subscribe: () => () => {}, onNavigation: () => () => {},
 dataSecurity: async () => ({ phase: 'legacy', recoveryAvailable: false }),
 mediaConnection: async () => ({ availability: 'not-configured', keyConfigured: false, settings: { enabled: false, endpoint: '', imageModel: '', transcriptionModel: '', speechModel: '', voice: '' } }),
 plugins: async () => ({ state: { format: 1, active: { format: 1, generation: 1, releaseDigest: 'a'.repeat(64), buildCompositionDigest: null, packages: [], updatedAt: new Date(0).toISOString() }, previous: null, pending: null }, installed: [], progress: [], host: { kind: 'server', id: 'settings-fixture', local: true } }),
 models: async () => state, webSearch: async () => ({ configured: false }),
 alertSettings: async () => { window.fixture.reads++; return preferences; },
 setAlertSettings: async value => { if (window.fixture.fail) throw Error('Disk failure'); preferences = value; window.fixture.saves.push(value); return value; },
 localModels: async () => ({ models: [] }),
};
createRoot(document.getElementById('root')).render(<div style={{ padding: 16, height: '100%' }}><ModelPicker connected onOpenChange={() => {}} /></div>);
`, resolveDir: process.cwd(), loader: 'tsx' }, bundle: true, write: false, outfile: 'settings-fixture.js', platform: 'browser', format: 'iife', jsx: 'automatic', loader: { '.svg': 'dataurl', '.png': 'dataurl', '.woff2': 'dataurl' }, plugins: [{ name: 'empty-compiled-settings-fixture', setup(context) {
 context.onResolve({ filter: /^ada:compiled-plugin-contributions$/ }, () => ({ path: 'empty', namespace: 'settings-fixture' }));
 context.onLoad({ filter: /.*/, namespace: 'settings-fixture' }, () => ({ contents: 'export const compiledPlugins=[]; export const availableCompiledRefs=[];', loader: 'js' }));
} }] });
const browser = await chromium.launch({ headless: true, ...(process.env.ADA_BROWSER_EXECUTABLE ? { executablePath: resolve(process.env.ADA_BROWSER_EXECUTABLE) } : {}) });
try {
 const page = await browser.newPage({ viewport: { width: 640, height: 800 }, reducedMotion: 'reduce' });
 const errors = []; page.on('pageerror', error => { errors.push(error.message); console.error('Settings fixture page error:', error.message); });
 await page.setContent('<html><head></head><body><div id="root"></div></body></html>');
 for (const file of bundle.outputFiles) {
  if (file.path.endsWith('.css')) await page.addStyleTag({ content: file.text });
  else if (file.path.endsWith('.js')) await page.addScriptTag({ content: file.text });
 }
 await page.locator('.model-trigger').click();
 await page.getByRole('tab', { name: 'Settings', exact: true }).click();
 assert.equal(await page.getByRole('tablist', { name: 'Settings categories' }).getByRole('tab').count(), 6);
 const connectors = page.getByRole('tab', { name: 'Connections', exact: true });
 await connectors.click();
 await page.getByLabel('OpenRouter API key', { exact: true }).fill('unsaved-secret');
 await page.getByRole('tab', { name: 'Sound', exact: true }).click();
 await page.getByLabel('Alert volume').fill('27');
 await page.getByRole('button', { name: 'Preview task completion sound', exact: true }).click();
 await page.evaluate(() => { window.fixture.audioNow += 1; });
 await page.getByRole('button', { name: 'Preview ada messages sound', exact: true }).click();
 assert.deepEqual(await page.evaluate(() => window.fixture.notes), [660, 880, 440, 440]);
 assert.ok((await page.evaluate(() => window.fixture.gains)).every(value => Math.abs(value - .27 * .18) < .000001));
 await page.getByLabel('Alert volume').fill('0');
 assert.equal(await page.getByRole('button', { name: 'Preview task completion sound', exact: true }).isDisabled(), true);
 await page.getByLabel('Alert volume').fill('27');
 await page.evaluate(() => { window.fixture.audioFail = true; });
 await page.getByRole('button', { name: 'Preview task completion sound', exact: true }).click();
 await page.getByText('Sound could not play. Check your audio output.', { exact: true }).waitFor();
 await page.evaluate(() => { window.fixture.audioFail = false; });
 await page.getByLabel('Task completion notifications', { exact: true }).uncheck();
 await page.getByLabel('Mute alert sounds', { exact: true }).check();
 assert.equal(await page.getByRole('button', { name: 'Preview task completion sound', exact: true }).isDisabled(), true);
 await page.getByRole('tab', { name: 'Memory', exact: true }).click();
 await page.getByRole('tab', { name: 'Sound', exact: true }).click();
 assert.equal(await page.getByLabel('Alert volume').inputValue(), '27');
 assert.equal(await page.evaluate(() => window.fixture.reads), 1, 'Changing categories must not reload sound drafts');
 await page.evaluate(() => { window.fixture.fail = true; });
 await page.getByRole('button', { name: 'Save sound settings', exact: true }).click();
 await page.getByText('Sound settings could not be saved. Your changes are still here.', { exact: true }).waitFor();
 assert.equal(await page.getByLabel('Alert volume').inputValue(), '27');
 await page.evaluate(() => { window.fixture.fail = false; });
 await page.getByRole('button', { name: 'Save sound settings', exact: true }).click();
 await page.waitForFunction(() => window.fixture.saves.length === 1);
 const saved = await page.evaluate(() => window.fixture.saves[0]);
 assert.equal(saved.volume, 27); assert.equal(saved.muted, true); assert.equal(saved.tasks, false); assert.equal(saved.messages, true);
 assert.equal(saved.taskSound, 'chime'); assert.equal(saved.messageSound, 'pulse');
 await connectors.click(); assert.equal(await page.getByLabel('OpenRouter API key', { exact: true }).inputValue(), 'unsaved-secret');
 await connectors.focus(); await page.keyboard.press('End');
 assert.equal(await page.getByRole('tab', { name: 'Sound', exact: true }).getAttribute('aria-selected'), 'true');
 await page.keyboard.press('Home'); assert.equal(await connectors.getAttribute('aria-selected'), 'true');
 for (const width of [460, 640]) {
  await page.setViewportSize({ width, height: 800 });
  await page.getByRole('tab', { name: 'Sound', exact: true }).click();
  const bounds = await page.locator('.sound-settings').evaluate(element => { const rect = element.getBoundingClientRect(); return { left: rect.left, right: rect.right }; });
  assert.ok(bounds.left >= 0 && bounds.right <= width, `Sound settings fit at ${width}px`);
  await page.screenshot({ path: resolve(screenshots, `sound-${width}.png`) });
  await connectors.click();
  await page.getByLabel('OpenRouter API key', { exact: true }).fill('');
  await page.screenshot({ path: resolve(screenshots, `connectors-${width}.png`) });
 }
 assert.deepEqual(errors, []);
 console.log('PASS: categorized Settings, keyboard tabs, independent preferences, failed-save draft, connector draft and 460/640px bounds. Fake renderer only.');
} finally { await browser.close(); }
