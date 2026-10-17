import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, readdir, mkdir, copyFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, relative } from 'node:path';

const baseline = 'ab96f4f9722f160bc1f79a3da04045cd262f9c36';
const changed = new Set(['apps/server/src/work/screen.ts', 'apps/server/src/work/screen-schema.ts', 'apps/server/src/work/coordinator.ts', 'resources/prompts/work.md']);
const reports = {}, reverse = process.argv.includes('--reverse');
const identity = JSON.parse(await readFile('dist/server/runtime.json', 'utf8')).build;
for (const mode of reverse ? ['candidate', 'baseline'] : ['baseline', 'candidate']) {
  const root = resolve('artifacts/screen-action-benchmark', mode); await mkdir(root, { recursive: true });
  const plugins = mode === 'baseline' ? [{ name: 'baseline-screen-contract', setup(build) {
    build.onLoad({ filter: /\.(?:ts|md)$/ }, ({ path }) => {
      const source = relative(process.cwd(), path).replaceAll('\\', '/'); if (!changed.has(source)) return;
      return { contents: execFileSync('git', ['show', `${baseline}:${source}`], { encoding: 'utf8', windowsHide: true }), loader: source.endsWith('.md') ? 'text' : 'ts', resolveDir: dirname(path) };
    });
  } }] : [];
  for (const [entry, output] of [['tests/fixtures/screen-action-workflow.ts', 'workflow.cjs'], ['apps/server/src/worker.ts', 'worker.cjs']]) {
    await build({ entryPoints: [entry], outfile: join(root, output), bundle: true, platform: 'node', target: 'node24', format: 'cjs',
      packages: 'external', loader: { '.md': 'text' }, define: { __ADA_BUILD__: JSON.stringify(identity) }, plugins });
  }
  for (const name of await readdir('dist/server')) if (/^migration.*\.sql$/.test(name)) await copyFile(join('dist/server', name), join(root, name));
  const result = await promisify(execFile)(process.execPath, [join(root, 'workflow.cjs')], { windowsHide: true, timeout: 45000 });
  reports[mode] = JSON.parse(result.stdout.trim()); console.log(JSON.stringify({ mode, ...reports[mode] }));
}
const reduction = 1 - reports.candidate.modelCalls / reports.baseline.modelCalls;
assert.ok(reduction >= 0.25); assert.equal(reports.candidate.verifiedFrames, reports.baseline.verifiedFrames);
assert.equal(reports.candidate.acceptedActions, reports.baseline.acceptedActions); assert.equal(reports.candidate.refusals, 0);
await writeFile(`artifacts/screen-action-benchmark${reverse ? '-reverse' : ''}.json`, JSON.stringify({ baselineCommit: baseline, ...reports, modelCallReduction: reduction,
  scope: 'Four counter inputs through the real coordinator, SQLite journal and retained image delivery. Fake desktop and fake model with fixed 300 ms decisions. No inference or owner input. This is not a live app speedup.' }, null, 2) + '\n');
