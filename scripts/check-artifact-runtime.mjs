import { build } from 'esbuild';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const run = promisify(execFile), taskId = randomUUID(), data = resolve('artifacts/artifact-runtime-qualification');
const workspace = join(data, 'workspaces', taskId); await mkdir(workspace, { recursive: true });
const helper = join(data, 'skill-runtime.mjs');
await build({ entryPoints: ['apps/server/src/work/skill-runtime.ts'], outfile: helper, bundle: true, platform: 'node', format: 'esm' });
const { loadWorkspaceDependencies } = await import(pathToFileURL(helper).href);
const runtime = await loadWorkspaceDependencies(workspace, new AbortController().signal);
const metadata = { taskId, purpose: 'Disposable artifact adapter qualification', runtime: runtime.receipt, source: 'scripts/fixtures/artifact-runtime-smoke.py' };
await writeFile(join(workspace, 'task.json'), JSON.stringify(metadata, null, 2));
const outputs = join(workspace, 'output');
const created = await run(runtime.pythonBinary, [resolve(metadata.source), outputs], { cwd: runtime.buildDirectory, windowsHide: true });
const checks = JSON.parse(created.stdout), rendered = [];
for (const path of checks.verified) {
  const name = path.split(/[\\/]/).at(-1), directory = join(workspace, 'renders', name);
  const args = [runtime.renderScript, path, '--output-dir', directory, ...(runtime.libreOffice ? ['--soffice', runtime.libreOffice] : [])];
  const result = await run(runtime.pythonBinary, args, { cwd: runtime.buildDirectory, windowsHide: true, maxBuffer: 4_000_000 });
  rendered.push({ source: path, ...JSON.parse(result.stdout) });
}
const files = await Promise.all(checks.verified.map(async path => { const bytes = await readFile(path); return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }; }));
const report = { ...metadata, checks: checks.checks, files, rendered, noModelsOrNetwork: true };
await writeFile(join(data, 'latest.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
