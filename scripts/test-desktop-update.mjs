import { _electron as electron } from 'playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdtemp, mkdir, cp, readFile, writeFile, readdir, rm, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname, basename } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';

const directory = await mkdtemp(join(tmpdir(), 'Ada desktop update '));
const executable = resolve(process.env.ADA_PACKAGE_DIR ?? 'release/Ada-desktop-update', 'Ada.exe');
const token = randomBytes(32).toString('hex'), instanceId = randomUUID();
const server = createServer((request, response) => {
  if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401); response.end(); return; }
  const path = new URL(request.url, 'http://localhost').pathname;
  response.setHeader('Content-Type', 'application/json');
  if (path === '/v1/health') response.end(JSON.stringify({ version: 1, instanceId }));
  else if (path === '/v1/conversation') response.end(JSON.stringify({ version: 1, sequence: 0, messages: [], tasks: [], handling: [] }));
  else { response.writeHead(503); response.end('{"message":"Fixture unavailable"}'); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
const env = { ...process.env, ADA_DATA_DIR: directory }; delete env.ELECTRON_RUN_AS_NODE; delete env.OPENROUTER_API_KEY;
let desktop;
const status = async () => JSON.parse(await readFile(join(directory, 'desktop', 'runtime-status.json'), 'utf8'));
async function until(predicate) {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) { try { if (await predicate()) return; } catch {} await new Promise(resolve => setTimeout(resolve, 100)); }
  throw new Error('Desktop update did not settle.');
}
async function sealed(broken = false) {
  const id = randomUUID(), root = join(directory, 'runtime-releases', id); await mkdir(root, { recursive: true });
  await cp(resolve(process.env.ADA_PACKAGE_DIR ?? 'release/Ada-desktop-update', 'resources/app'), join(root, 'desktop'), { recursive: true });
  if (broken) await writeFile(join(root, 'desktop', 'desktop-entry.cjs'), 'throw new Error("Synthetic desktop startup failure");');
  await writeFile(join(root, 'runtime-entry.cjs'), 'exports.startServer=()=>{};');
  const files = [];
  async function inventory(folder = '') {
    for (const entry of await readdir(join(root, folder), { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) await inventory(path);
      else { const bytes = await readFile(join(root, path)); files.push({ path: path.replaceAll('\\', '/'), bytes: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') }); }
    }
  }
  await inventory();
  const release = { version: 1, id, proposalId: randomUUID(), evaluationId: randomUUID(), createdAt: new Date().toISOString(), sourceHash: 'fixture',
    metadata: { protocol: 1, schema: 14, build: { sourceHash: 'fixture' }, desktop: { electron: JSON.parse(await readFile('node_modules/electron/package.json', 'utf8')).version, sourceHash: 'fixture' } }, files };
  const bytes = JSON.stringify(release); await writeFile(join(root, 'release.json'), bytes);
  return { id, hash: createHash('sha256').update(bytes).digest('hex') };
}
async function select(current, previous) {
  const root = join(directory, 'runtime-releases'); await mkdir(root, { recursive: true });
  const temporary = join(root, `${randomUUID()}.tmp`); await writeFile(temporary, JSON.stringify({ version: 1, current, previous, provisional: true, checkpointId: randomUUID(), adoptedAt: new Date().toISOString() }));
  await rename(temporary, join(root, 'active.json'));
}
try {
  desktop = await electron.launch({ executablePath: executable, env });
  await until(async () => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  await page.getByLabel('Message', { exact: true }).fill('Preserve this unsent draft through the update.');
  await until(async () => (await status()).reference === null);
  const originalPid = (await status()).pid, reference = await sealed();
  await select(reference, null);
  await until(async () => { const value = await status(); return value.reference?.id === reference.id && value.pid !== originalPid; });
  const adoptedPid = (await status()).pid;
  assert.equal(JSON.parse(await readFile(join(directory, 'desktop/input.json'), 'utf8')).draft, 'Preserve this unsent draft through the update.');
  await select(null, reference);
  await until(async () => { const value = await status(); return value.reference === null && value.pid !== adoptedPid; });
  const restoredPid = (await status()).pid, broken = await sealed(true);
  await select(broken, null);
  await until(async () => { const value = await status(); return value.reference === null && value.pid !== restoredPid && value.error?.includes('installed interface is running') && JSON.parse(await readFile(join(directory, 'desktop/runtime-failed.json'), 'utf8')).reference.id === broken.id; });
  const recoveredPid = (await status()).pid;
  await new Promise(resolve => setTimeout(resolve, 3500));
  assert.equal((await status()).pid, recoveredPid, 'A broken desktop must not keep relaunching.');
  assert.equal(JSON.parse(await readFile(join(directory, 'desktop/input.json'), 'utf8')).draft, 'Preserve this unsent draft through the update.');
  console.log('Packaged desktop adoption, restoration, draft preservation, startup fallback and no relaunch loop passed.');
} finally {
  await desktop?.close().catch(() => {});
  const current = await status().catch(() => null);
  if (current) {
    const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile', '-Command', `(Get-Process -Id ${Number(current.pid)} -ErrorAction SilentlyContinue).Path`], { windowsHide: true });
    if (stdout.trim()) { assert.equal(resolve(stdout.trim()).toLowerCase(), executable.toLowerCase()); process.kill(current.pid); }
  }
  server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada desktop update '));
  await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
