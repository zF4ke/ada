import { build } from 'esbuild';
import { execFileSync, spawn } from 'node:child_process';
import { readFile, readdir, mkdir, copyFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, relative } from 'node:path';

const baseline = '317d621dd401eb0be6ccd57c788706a57560960b';
const changed = new Set(['apps/server/src/work/store.ts', 'apps/server/src/work/coordinator.ts', 'apps/server/src/work/tools.ts',
  'apps/server/src/self-change/cleanup.ts', 'apps/server/src/conversation/follow-through-store.ts']);
const identity = JSON.parse(await readFile('dist/server/runtime.json', 'utf8')).build;
const reports = {};
const reverse = process.argv.includes('--reverse');
for (const mode of reverse ? ['candidate', 'baseline'] : ['baseline', 'candidate']) {
  const root = resolve('artifacts/work-loop-benchmark', mode); await mkdir(root, { recursive: true });
  const plugins = mode === 'baseline' ? [{ name: 'retained-baseline-source', setup(build) {
    build.onLoad({ filter: /\.ts$/ }, async ({ path }) => {
      const source = relative(process.cwd(), path).replaceAll('\\', '/');
      if (!changed.has(source)) return;
      return { contents: execFileSync('git', ['show', `${baseline}:${source}`], { encoding: 'utf8', windowsHide: true }), loader: 'ts', resolveDir: dirname(path) };
    });
  } }] : [];
  for (const [entry, output] of [['tests/fixtures/work-loop-benchmark.ts', 'benchmark.cjs'], ['apps/server/src/worker.ts', 'worker.cjs']]) {
    await build({ entryPoints: [entry], outfile: join(root, output), bundle: true, platform: 'node', target: 'node24', format: 'cjs',
      packages: 'external', loader: { '.md': 'text' }, define: { __ADA_BUILD__: JSON.stringify(identity) }, plugins });
  }
  for (const name of await readdir('dist/server')) if (/^migration.*\.sql$/.test(name)) await copyFile(join('dist/server', name), join(root, name));
  const output = await new Promise((done, reject) => {
    const child = spawn(process.execPath, [join(root, 'benchmark.cjs')], { windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'] });
    let text = ''; child.stdout.on('data', data => { text += data; }); child.once('error', reject);
    child.once('exit', code => code === 0 ? done(text) : reject(new Error(`${mode} benchmark exited ${code}`)));
  });
  reports[mode] = JSON.parse(String(output).trim()); console.log(JSON.stringify({ mode, ...reports[mode] }));
}
reports.baselineCommit = baseline;
reports.scope = 'Synthetic 96 MiB retained task history and eight local read operations through the real coordinator and reply-readiness loop. Fake models, no desktop control or inference. This measures loop overhead, not a live task completion speedup.';
await writeFile(`artifacts/work-loop-benchmark${reverse ? '-reverse' : ''}.json`, JSON.stringify(reports, null, 2) + '\n');
