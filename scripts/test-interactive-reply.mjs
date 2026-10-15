import { _electron as electron } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';

await requireDesktopEntry();
if (!process.env.ADA_PACKAGE_DIR) await build({ bundle: true, platform: 'browser', target: 'chrome148', entryPoints: ['apps/desktop/src/renderer/main.tsx'], outfile: 'dist/desktop/renderer/renderer.js', loader: { '.svg': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"' }, minify: true });
const directory = await mkdtemp(join(tmpdir(), 'Ada interactive reply ')), fixture = productPreviewFixture();
fixture.snapshot.tasks = [];
fixture.snapshot.messages[0].content = 'Help us split the bill and compare the two shares.';
fixture.snapshot.handling[0].taskIds = [];
fixture.snapshot.handling[0].consequences = [{ kind: 'reply', text: 'Adjust the group size and total.', span: { start: 0, end: fixture.snapshot.messages[0].content.length, quote: fixture.snapshot.messages[0].content }, view: {
  version: 1, state: { people: 4, total: 48, includeTip: false, mode: 'equal' }, nodes: [
    { kind: 'group', layout: 'row', children: [
      { kind: 'slider', key: 'people', label: 'People', min: 1, max: 12, step: 1 },
      { kind: 'number', key: 'total', label: 'Total bill', min: 0, max: 10000, step: 0.01 },
    ] },
    { kind: 'metric', label: 'Per person', value: { op: 'divide', args: [{ get: 'total' }, { get: 'people' }] }, format: 'number' },
    { kind: 'chart', variant: 'bar', points: [{ label: 'Total', value: { get: 'total' } }, { label: 'Per person', value: { op: 'divide', args: [{ get: 'total' }, { get: 'people' }] } }] },
    { kind: 'toggle', key: 'includeTip', label: 'Include a tip' },
    { kind: 'select', key: 'mode', label: 'Split', options: [{ label: 'Equal shares', value: 'equal' }, { label: 'Custom shares', value: 'custom' }] },
    { kind: 'submit', label: 'Ask about this split', prompt: 'Explain this split', fields: ['people', 'total', 'mode'] },
  ],
} }];
let submissions = 0;
let mediaSaves = 0, rejectMediaSave = true;
let media = { settings: { enabled: false, endpoint: 'https://api.openai.com/v1', imageModel: '', transcriptionModel: '', speechModel: '', voice: '' }, keyConfigured: false, credentialSource: null, capabilities: { imageGeneration: false, imageEditing: false, transcription: false, speech: false }, availability: 'not-configured', qualification: 'not-live-tested' };
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const server = createServer(async (req, res) => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/v1/health') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ version: 1, instanceId })); }
  else if (url.pathname === '/v1/media') {
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'PUT') {
      const chunks = []; for await (const chunk of req) chunks.push(chunk); const input = JSON.parse(Buffer.concat(chunks)); mediaSaves++;
      if (rejectMediaSave) { res.statusCode = 400; res.end(JSON.stringify({ error: 'Fixture connection unavailable. Your draft is retained.' })); return; }
      assert.equal(input.apiKey, 'fixture-api-key');
      media = { ...media, settings: input.settings, keyConfigured: true, credentialSource: 'stored', availability: 'configured', capabilities: { imageGeneration: true, imageEditing: true, transcription: true, speech: true } };
    }
    res.end(JSON.stringify(media));
  }
  else if (req.method === 'POST' && url.pathname === '/v1/input') { submissions++; const chunks = []; for await (const chunk of req) chunks.push(chunk); const request = JSON.parse(Buffer.concat(chunks)); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ kind: 'input.accepted', commandId: request.commandId, sequence: 3, content: request.content, receivedAt: new Date().toISOString() })); }
  else fixture.handle(req, res, url);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
let desktop; const report = [];
try {
  const packaged = process.env.ADA_PACKAGE_DIR;
  desktop = await electron.launch({ executablePath: resolve(packaged ? join(packaged, 'Ada.exe') : 'node_modules/electron/dist/electron.exe'), args: packaged ? [] : [resolve('dist/desktop/main.cjs')], env });
  await desktop.firstWindow();
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html'); assert.ok(page, 'Use the actual conversation window.');
  await page.waitForFunction(async () => window.ada && (await window.ada.state()).connection === 'connected');
  const view = page.getByRole('region', { name: 'Interactive reply' }); await view.waitFor();
  await page.getByLabel('People', { exact: true }).fill('6');
  assert.equal(await view.locator('.interactive-metric output').textContent(), '8');
  await page.getByLabel('Total bill', { exact: true }).fill('60');
  assert.equal(await view.locator('.interactive-metric output').textContent(), '10');
  await page.getByLabel('Include a tip').check(); await page.getByLabel('Split', { exact: true }).selectOption('custom');
  assert.equal(submissions, 0, 'Local controls do not invoke a model or submit owner commands');
  await mkdir('artifacts/interactive-ui', { recursive: true });
  for (const width of [760, 460]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const window = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html'); window.setSize(width, 940); }, width);
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const overflow = await page.evaluate(() => [...document.querySelectorAll('.conversation,.conversation-content,.turn-messages,.ada-response,.interactive-view,.interactive-chart')].map(element => ({ name: element.className, client: element.clientWidth, scroll: element.scrollWidth, left: element.scrollLeft, bounds: element.getBoundingClientRect().toJSON(), padding: getComputedStyle(element).padding, boxSizing: getComputedStyle(element).boxSizing })));
    assert.ok(overflow.every(item => item.scroll <= item.client + 1), `Reply overflow: ${JSON.stringify(overflow)}`);
    await writeFile(`artifacts/interactive-ui/geometry-${width}.json`, JSON.stringify(overflow, null, 2));
    await page.screenshot({ path: `artifacts/interactive-ui/reply-${width}.png` });
    const audit = await new AxeBuilder({ page }).setLegacyMode().include('.interactive-view').analyze();
    assert.deepEqual(audit.violations.map(value => value.id), []);
    report.push({ width, violations: audit.violations.length });
  }
  await page.getByRole('button', { name: 'Ask about this split' }).click();
  await page.waitForTimeout(400); assert.equal(submissions, 1);
  await page.locator('.model-trigger').click();
  await page.getByRole('tab', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Connections', exact: true }).click();
  await page.getByRole('button', { name: 'Configure images and voice', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Images and voice', exact: true });
  await editor.getByLabel('Enable images and voice').check();
  for (const [label, value] of [['Image model', 'fixture-image'], ['Transcription model', 'fixture-transcription'], ['Speech model', 'fixture-speech'], ['Voice', 'fixture-voice'], ['API key', 'fixture-api-key']]) await editor.getByLabel(label, { exact: true }).fill(value);
  await editor.getByRole('button', { name: 'Save', exact: true }).click();
  await editor.getByText('Fixture connection unavailable. Your draft is retained.', { exact: true }).waitFor();
  assert.equal(await editor.getByLabel('Image model', { exact: true }).inputValue(), 'fixture-image');
  assert.equal(await editor.getByLabel('API key', { exact: true }).inputValue(), 'fixture-api-key');
  rejectMediaSave = false;
  await editor.getByRole('button', { name: 'Save', exact: true }).click(); await editor.waitFor({ state: 'hidden' });
  assert.equal(mediaSaves, 2); assert.equal(media.settings.enabled, true);
  await page.getByRole('button', { name: 'Configure images and voice', exact: true }).click();
  assert.equal(await editor.getByLabel('API key', { exact: true }).inputValue(), '');
  for (const width of [760, 460]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').setSize(width, 940); }, width);
    await page.waitForTimeout(250);
    assert.equal(await editor.evaluate(element => element.scrollWidth > element.clientWidth), false);
    assert.equal(await editor.locator('details, summary').count(), 0);
    await page.screenshot({ path: `artifacts/interactive-ui/media-${width}.png` });
    const audit = await new AxeBuilder({ page }).setLegacyMode().include('.app-dialog').analyze(); assert.deepEqual(audit.violations.map(value => value.id), []);
  }
  await writeFile('artifacts/interactive-ui/report.json', JSON.stringify({ states: report, localCalculations: true, explicitSubmission: true }, null, 2));
  console.log('Native interactive reply and media settings: calculations, explicit submission, authenticated bridge, draft recovery, narrow layouts and accessibility passed.');
} catch (error) {
  const page = desktop?.windows().find(page => page.url() === 'ada://app/index.html');
  if (page) { await mkdir('artifacts/interactive-ui', { recursive: true }); await page.screenshot({ path: 'artifacts/interactive-ui/failure.png' }).catch(() => {}); await writeFile('artifacts/interactive-ui/failure.html', await page.content()); }
  throw error;
} finally {
  await desktop?.close(); server.closeAllConnections(); await new Promise(done => server.close(done));
  assert.equal(dirname(directory), tmpdir()); await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
