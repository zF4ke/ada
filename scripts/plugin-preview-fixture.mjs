import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { canonical } from '../packages/plugins/src/identity.ts';

/** Generated package identities with fake account state. No package worker or external API runs. */
export async function pluginPreviewFixture({ instanceId = randomUUID(), action, cancelJob, acceptInstall = false, root = resolve('dist/server') } = {}) {
  const inventory = JSON.parse(await readFile(join(root, 'builtin-inventory.json'), 'utf8'));
  const now = new Date().toISOString(), requests = [];
  const installed = await Promise.all(inventory.packages.map(async item => {
    const manifest = JSON.parse(await readFile(join(root, item.path, 'ada-plugin.json'), 'utf8'));
    const digest = createHash('sha256').update(canonical(manifest)).digest('hex');
    if (digest !== item.digest) throw new Error('Build the complete plugin inventory before running a UI fixture.');
    const reference = { id: manifest.id, version: manifest.version, digest };
    return { reference, manifest, receipt: { format: 1, package: reference, manifestDigest: digest, origin: { kind: 'bundled', release: inventory.releaseDigest }, acquiredAt: now }, path: join(root, item.path), integrity: 'verified', verifiedAt: now };
  }));
  const active = { format: 1, generation: 1, releaseDigest: inventory.releaseDigest, buildCompositionDigest: null, packages: installed.filter(item => item.manifest.enabledByDefault).map(item => ({ package: item.reference, enabled: true, grants: item.manifest.grants, grantRevision: 1 })), updatedAt: now };
  const library = { state: { format: 1, active, previous: null, pending: null }, installed, progress: [], jobs: [], host: { kind: 'server', id: instanceId, local: true }, trust: 'Executable plugins run with your Windows account authority. Plugin processes are not an OS sandbox.' };
  const states = {
    'ada.discord': { connected: false, access: 'read-only' },
    'ada.google-calendar': { configured: false, connected: false, authorizing: false, access: 'read-only' },
  };
  async function include(folder, enabled = true) {
    const manifest = JSON.parse(await readFile(join(folder, 'ada-plugin.json'), 'utf8'));
    const digest = createHash('sha256').update(canonical(manifest)).digest('hex'), reference = { id: manifest.id, version: manifest.version, digest };
    const item = { reference, manifest, receipt: { format: 1, package: reference, manifestDigest: digest, origin: { kind: 'local', path: folder }, acquiredAt: now }, path: folder, integrity: 'verified', verifiedAt: now };
    installed.push(item); active.packages.push({ package: reference, enabled, grants: manifest.grants, grantRevision: 1 }); active.generation++;
    return item;
  }
  function answer(res, value, status = 200) { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); }
  async function handle(req, res, url) {
    if (!url.pathname.startsWith('/v1/plugins')) return false;
    if (req.method !== 'GET' && req.headers['x-ada-plugin-host'] !== library.host.id) { answer(res, { message: 'The plugin host changed. Refresh before continuing.' }, 409); return true; }
    if (url.pathname === '/v1/plugins' && req.method === 'GET') { requests.push({ kind: 'library' }); answer(res, library); return true; }
    let bytes = ''; for await (const chunk of req) bytes += chunk;
    const command = JSON.parse(bytes || '{}'); requests.push(structuredClone(command));
    if (url.pathname === '/v1/plugins/view') {
      const item = installed.find(item => item.reference.digest === command.binding?.package.digest);
      const view = item?.manifest.contributes.views?.find(view => view.id === command.viewId && view.kind === 'sandbox');
      if (!view) { answer(res, { message: 'Missing fixture view.' }, 404); return true; }
      answer(res, { title: view.title, html: await readFile(join(item.path, view.path), 'utf8'), actions: view.actions }); return true;
    }
    if (url.pathname === '/v1/plugins/asset') {
      const item = installed.find(item => item.reference.digest === command.reference?.digest);
      const file = item?.manifest.files.find(file => file.path === command.path);
      if (!file) { answer(res, { message: 'Missing fixture asset.' }, 404); return true; }
      const content = await readFile(join(item.path, file.path));
      answer(res, { mediaType: 'image/svg+xml', bytes: content.length, base64: content.toString('base64'), sha256: createHash('sha256').update(content).digest('hex') }); return true;
    }
    if (url.pathname !== '/v1/plugins/command') { answer(res, { message: 'Unsupported plugin fixture request.' }, 404); return true; }
    if (command.kind === 'action') {
      const id = command.binding?.package.id;
      const selected = active.packages.find(value => value.package.digest === command.binding?.package.digest && value.enabled);
      if (!selected || command.binding.generation !== active.generation) { answer(res, { message: 'The plugin selection changed.' }, 409); return true; }
      try {
        const value = action ? await action(command, states) : states[id];
        answer(res, { outcome: 'succeeded', released: true, value });
      } catch (failure) { answer(res, { outcome: 'failed', released: true, value: { error: failure.message } }); }
    } else if (command.kind === 'install' && acceptInstall) {
      const id = randomUUID(); library.jobs.push({ id, kind: 'install', status: 'completed', acceptedAt: now, updatedAt: now }); answer(res, { operationId: id, library }, 202);
    } else if (command.kind === 'select') {
      if (command.expectedGeneration !== active.generation) { answer(res, { message: 'Refresh the current selection.' }, 409); return true; }
      library.state.previous = structuredClone(active); active.packages = command.packages; active.generation++; active.updatedAt = new Date().toISOString();
      answer(res, { operationId: randomUUID(), library });
    } else if (command.kind === 'cancel-job') {
      const job = library.jobs.find(job => job.id === command.jobId);
      if (!job) { answer(res, { message: 'The fixture job changed.' }, 409); return true; }
      job.progress = { id: job.id, phase: 'stopping', at: new Date().toISOString(), detail: job.progress?.detail };
      await cancelJob?.(job); job.status = 'cancelled'; answer(res, library);
    } else if (command.kind === 'dismiss-job') { library.jobs = library.jobs.filter(job => job.id !== command.jobId); answer(res, library); }
    else if (command.kind === 'cancel-pending') { library.state.pending = null; library.progress = []; answer(res, library); }
    else { answer(res, { message: 'This fixture does not install or run code.' }, 400); }
    return true;
  }
  return { library, states, requests, handle, include };
}
