import { _electron as electron } from 'playwright';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { basename, dirname, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { requireDesktopEntry } from './desktop-preflight.mjs';

if (!process.env.ADA_TEST_PACKAGE) await requireDesktopEntry();
const data = await mkdtemp(join(tmpdir(), 'Ada memory ui '));
const seeded = JSON.parse(execFileSync(process.execPath, [resolve('dist/tests/seed-memory-ui.cjs'), data], { encoding: 'utf8', windowsHide: true }));
const installation = { version: 1, components: { client: true, server: true }, startup: { clientAtLogin: false, serverAtLogin: false }, serverPaused: true };
await writeFile(join(data, 'installation.json'), JSON.stringify(installation));
const packaged = process.env.ADA_TEST_PACKAGE, env = { ...process.env, ADA_DATA_DIR: data, ADA_NODE_PATH: packaged ? resolve(packaged, 'resources/server/node.exe') : process.execPath };
delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY; delete env.OPENCODE_API_KEY;
const desktop = await electron.launch({ executablePath: packaged ? resolve(packaged, 'Ada.exe') : resolve('node_modules/electron/dist/electron.exe'),
  args: [packaged ? resolve(packaged, 'resources/app/main.cjs') : resolve('dist/desktop/main.cjs')], env });
let errors = [], page;
try {
  await desktop.firstWindow();
  const deadline = Date.now() + 10000;
  while (!desktop.windows().some(window => window.url() === 'ada://app/index.html')) {
    if (Date.now() > deadline) throw new Error('The main window did not load.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  page = desktop.windows().find(window => window.url() === 'ada://app/index.html');
  assert.ok(page); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const rail = desktop.windows().find(window => window.url().endsWith('?navigation')); assert.ok(rail);
  await rail.getByRole('button', { name: 'Memory', exact: true }).click();
  await page.getByRole('heading', { name: 'Memory', exact: true }).waitFor();
  assert.notEqual((await page.evaluate(() => window.ada.state())).connection, 'connected');
  assert.equal(await page.locator('.memory-browser').getAttribute('aria-busy'), 'true');
  await page.getByRole('button', { name: 'Imports', exact: true }).click();
  await page.getByRole('button', { name: 'Memory review', exact: true }).click();
  await page.getByRole('button', { name: 'Explore connections', exact: true }).click();
  const explorer = page.getByRole('region', { name: 'Connected memory' }); await explorer.waitFor();
  await page.getByLabel('Search text', { exact: true }).fill('Reading practice');
  await explorer.getByLabel('Search connections', { exact: true }).fill('Document');
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.equal(await page.getByText(/^Loading (memory|imports|reviews|connections)/).count(), 0, 'The main startup indicator remains the only connection status.');
  assert.equal(await page.getByText(/Could not load/).count(), 0, 'Views wait for the real API without reporting a startup failure.');
  await writeFile(join(data, 'installation.json'), JSON.stringify({ ...installation, serverPaused: false }));
  const connectedBy = Date.now() + 30000;
  while ((await page.evaluate(() => window.ada.state())).connection !== 'connected') {
    if (Date.now() > connectedBy) throw new Error('The seeded local server did not connect.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await page.locator('.memory-results .memory-result').first().waitFor();
  await explorer.getByRole('button', { name: /Document review\s*Candidate ability/ }).waitFor();
  assert.equal(await page.getByLabel('Search text', { exact: true }).inputValue(), 'Reading practice');
  assert.equal(await explorer.getByLabel('Search connections', { exact: true }).inputValue(), 'Document');
  await page.getByText('No imports yet. Ask Ada to import a file in chat.', { exact: true }).waitFor();
  assert.equal(await page.getByText(/Could not load/).count(), 0);
  console.log('Memory, imports, reviews and connected search loaded automatically after a real delayed server start, retaining filters and open disclosures.');
  await page.getByRole('button', { name: 'Imports', exact: true }).click();
  await page.getByRole('button', { name: 'Memory review', exact: true }).click();
  await page.getByLabel('Search text', { exact: true }).fill('');
  await explorer.getByLabel('Search connections', { exact: true }).fill('');
  const memory = await page.evaluate(() => window.ada.browseKnowledge('', '', 0));
  assert.ok(memory.records.length > 0, 'The ordinary memory browser loads retained records.');
  await explorer.getByRole('combobox', { name: 'Show', exact: true }).click();
  await page.getByRole('option', { name: 'Candidate abilities', exact: true }).click();
  await explorer.getByRole('button', { name: /Document review\s*Candidate ability/ }).click();
  const evidence = page.getByRole('region', { name: 'Ability evidence' }); await evidence.waitFor();
  await evidence.getByText(/Recorded task failed/).waitFor();
  console.log('Rendered candidate ability with its recorded failed outcome.');
  const initialEpoch = (await page.evaluate(() => window.ada.state())).connectionEpoch;
  assert.ok(initialEpoch > 0, 'The client exposes the accepted connection generation.');
  await writeFile(join(data, 'installation.json'), JSON.stringify(installation));
  const connection = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8'));
  const stopped = await fetch(`http://127.0.0.1:${connection.port}/v1/shutdown`, {
    method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
  assert.ok(stopped.ok);
  const disconnectedBy = Date.now() + 15000;
  while ((await page.evaluate(() => window.ada.state())).connection === 'connected') {
    if (Date.now() > disconnectedBy) throw new Error('The isolated server disconnect was not observed.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await evidence.getByText(/Recorded task failed/).waitFor();
  await writeFile(join(data, 'installation.json'), JSON.stringify({ ...installation, serverPaused: false }));
  const reconnectedBy = Date.now() + 30000;
  while ((await page.evaluate(() => window.ada.state())).connection !== 'connected') {
    if (Date.now() > reconnectedBy) throw new Error('The isolated server did not reconnect automatically.');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.ok((await page.evaluate(() => window.ada.state())).connectionEpoch > initialEpoch);
  await evidence.getByText(/Recorded task failed/).waitFor();
  assert.equal(await explorer.getByRole('button', { name: /Document review\s*Candidate ability/ }).getAttribute('aria-expanded'), 'true');
  assert.equal(await explorer.getByRole('combobox', { name: 'Show', exact: true }).innerText(), 'Candidate abilities');
  assert.equal(await page.getByText(/Could not load/).count(), 0);
  console.log('Real disconnect and reconnect retained the selected ability, filter and its evidence while refreshing the connection generation.');
  assert.equal(await evidence.locator('.ability-evidence-link').count(), 12);
  await evidence.getByRole('button', { name: 'Fact checking', exact: true }).waitFor();
  await mkdir('artifacts/memory', { recursive: true }); await page.screenshot({ path: 'artifacts/memory/candidate-ability.png' });
  await evidence.getByRole('button', { name: 'More evidence', exact: true }).click();
  await page.waitForFunction(() => document.querySelectorAll('.ability-evidence-link').length === 8, undefined, { timeout: 15000 });
  await evidence.getByRole('button', { name: 'Previous evidence', exact: true }).click();
  await evidence.getByText(/Recorded task failed/).waitFor();
  const loaded = await page.evaluate(async id => ({ graph: await window.ada.knowledgeGraphSearch('', 'group'), ability: await window.ada.knowledgeAbility(id) }), seeded.groupId);
  assert.equal(loaded.graph.records.length, 2); assert.equal(loaded.ability.evidence.length, 12); assert.ok(loaded.ability.nextCursor);
  await desktop.evaluate(({ BrowserWindow }) => { const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html'); view.setMinimumSize(460, 76); view.setBounds({ width: 460, height: 650 }); });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: 'artifacts/memory/candidate-ability-narrow.png' });
  await evidence.getByRole('button', { name: 'Fact checking', exact: true }).click();
  await page.getByRole('heading', { name: 'Fact checking', exact: true }).waitFor();
  await explorer.getByRole('button', { name: /Fact checking\s*Candidate ability/ }).click();
  await explorer.getByLabel('Search connections', { exact: true }).fill('Missing connection');
  await explorer.getByText('No matching connections.', { exact: true }).waitFor();
  assert.deepEqual(errors, []); console.log('Native memory explorer, real SQLite APIs, evidence pagination, overlapping abilities and narrow layout passed.');
} catch (error) {
  if (page) console.error(await page.evaluate(() => window.ada.state()).then(state => ({ connection: state.connection, error: state.error })).catch(() => ({})));
  if (page) { console.error(await page.locator('body').innerText().catch(() => 'The renderer became unavailable.'));
    await mkdir('artifacts/memory', { recursive: true }); await page.screenshot({ path: 'artifacts/memory/explorer-failure.png' }).catch(() => {}); }
  throw error;
} finally {
  const exited = new Promise(done => { if (desktop.process().exitCode !== null) done(); else desktop.process().once('exit', done); });
  await Promise.race([desktop.evaluate(({ app }) => app.quit()).catch(() => {}), new Promise(done => setTimeout(done, 3000))]);
  const fallback = setTimeout(() => desktop.process().kill(), 5000);
  await exited; clearTimeout(fallback);
  try { const connection = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')); await fetch(`http://127.0.0.1:${connection.port}/v1/shutdown`, {
    method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(5000) }); } catch {}
  assert.equal(dirname(resolve(data)), resolve(tmpdir())); assert.ok(basename(data).startsWith('Ada memory ui '));
  await rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
