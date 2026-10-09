import { _electron as electron } from 'playwright';
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join, resolve, basename, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { requireDesktopEntry } from './desktop-preflight.mjs';

await requireDesktopEntry();
const data = await mkdtemp(join(tmpdir(), 'Ada insight ui '));
execFileSync(process.execPath, [resolve('dist/tests/seed-memory-insights.cjs'), data], { encoding: 'utf8', windowsHide: true });
const installation = { version: 1, components: { client: true, server: true }, startup: { clientAtLogin: false, serverAtLogin: false }, serverPaused: false };
await writeFile(join(data, 'installation.json'), JSON.stringify(installation));
await writeFile(join(data, 'devices.json'), JSON.stringify({ version: 1, id: randomUUID(), enabled: false, port: 43127, peers: [] }));
const env = { ...process.env, ADA_DATA_DIR: data, ADA_NODE_PATH: process.execPath };
delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY; delete env.OPENCODE_API_KEY;
const desktop = await electron.launch({ executablePath: resolve('node_modules/electron/dist/electron.exe'), args: [resolve('dist/desktop/main.cjs')], env });
const wait = async check => { const until = Date.now() + 30000; while (!await check()) { assert.ok(Date.now() < until, 'Expected native state did not arrive.'); await new Promise(done => setTimeout(done, 50)); } };
try {
  await desktop.firstWindow(); await wait(() => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await wait(async () => (await page.evaluate(() => window.ada.state())).connection === 'connected');
  await page.getByText('Does explicit approval still apply to audit layouts? Routine drafts have a different rule.', { exact: true }).waitFor();
  assert.equal((await page.evaluate(() => window.ada.state())).snapshot.messages.length, 0);
  let connection = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8'));
  const request = path => fetch(`http://127.0.0.1:${connection.port}${path}`, { headers: { Authorization: `Bearer ${connection.token}` } });
  assert.equal((await fetch(`http://127.0.0.1:${connection.port}/v1/knowledge/insights`)).status, 401);
  const state = await page.evaluate(() => window.ada.state()), clientId = state.local.insightClientId;
  await wait(async () => (await (await request(`/v1/knowledge/insights?clientId=${clientId}&receipt=notified`)).json()).items.length === 0);
  assert.equal((await page.evaluate(() => window.ada.memoryInsights())).items.length, 1, 'Notification receipt leaves the chat finding visible.');
  const epoch = state.connectionEpoch;
  await writeFile(join(data, 'installation.json'), JSON.stringify({ ...installation, serverPaused: true }));
  await fetch(`http://127.0.0.1:${connection.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }) });
  await wait(async () => (await page.evaluate(() => window.ada.state())).connection !== 'connected');
  await writeFile(join(data, 'installation.json'), JSON.stringify(installation));
  await wait(async () => (await page.evaluate(() => window.ada.state())).connection === 'connected' && (await page.evaluate(() => window.ada.state())).connectionEpoch > epoch);
  connection = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8'));
  await page.getByText('Does explicit approval still apply to audit layouts? Routine drafts have a different rule.', { exact: true }).waitFor();
  assert.equal((await (await request(`/v1/knowledge/insights?clientId=${clientId}&receipt=notified`)).json()).items.length, 0);
  await page.getByRole('button', { name: 'Evidence', exact: true }).click();
  await page.getByText('The audit requires approval. Routine drafts may use automatic styling.', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Close source details', exact: true }).click();
  await page.getByRole('button', { name: 'Dismiss insight', exact: true }).click();
  await wait(async () => (await page.evaluate(() => window.ada.memoryInsights())).items.length === 0);
  assert.deepEqual(errors, []);
  await mkdir('artifacts/memory', { recursive: true }); await page.screenshot({ path: 'artifacts/memory/insight-dismissed.png' });
  console.log('Native chat finding, exact evidence inspection, authenticated API, durable notification receipt, real server reconnect and view-only dismissal passed. No model response was injected or invoked.');
} finally {
  const exited = new Promise(done => { if (desktop.process().exitCode !== null) done(); else desktop.process().once('exit', done); });
  await Promise.race([desktop.evaluate(({ app }) => app.quit()).catch(() => {}), new Promise(done => setTimeout(done, 3000))]);
  const fallback = setTimeout(() => desktop.process().kill(), 5000); await exited; clearTimeout(fallback);
  try { const connection = JSON.parse(await readFile(join(data, 'connection.json'), 'utf8')); await fetch(`http://127.0.0.1:${connection.port}/v1/shutdown`, { method: 'POST', headers: { Authorization: `Bearer ${connection.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ confirm: true }), signal: AbortSignal.timeout(5000) }); } catch {}
  assert.equal(dirname(resolve(data)), resolve(tmpdir())); assert.ok(basename(data).startsWith('Ada insight ui '));
  await rm(data, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
