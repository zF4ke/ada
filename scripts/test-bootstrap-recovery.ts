import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve, dirname, basename } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { ensureDevelopment } from '../apps/server/src/self-change/development.ts';
import { WindowsProcess } from '../apps/server/src/work/process.ts';

async function main() {
  const packageRoot = resolve(process.argv.find(value => value.startsWith('--package='))?.slice(10) ?? 'release/Ada');
  const root = await mkdtemp(join(tmpdir(), 'Ada interrupted bootstrap ')), data = join(root, 'owner');
  const packaged = join(packageRoot, 'resources/development'), installed = join(data, 'app/resources/development');
  const runner = new WindowsProcess(join(packageRoot, 'resources/server/AdaJob.exe'));
  try {
    await mkdir(installed, { recursive: true }); await cp(packaged, installed, { recursive: true });
    await writeFile(join(data, 'owner-evidence.txt'), 'Retain this owner evidence through interruption.');
    const manifest = await readFile(join(installed, 'source/source.json'), 'utf8');
    const before = createHash('sha256').update(manifest).digest('hex');
    const controller = new AbortController(); let dispatched = false, cancelledProcess = false;
    class InterruptedProcess extends WindowsProcess {
      override async run(...args: Parameters<WindowsProcess['run']>) {
        dispatched = true;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const authorize = async () => { const allowed = await args[2](); if (allowed) timer = setTimeout(() => controller.abort(new Error('Actual acceptance interruption during tool expansion.')), 1000); return allowed; };
        try { const result = await super.run(args[0], args[1], authorize, args[3]); cancelledProcess = result.started && result.outcome === 'cancelled' && result.released; return result; }
        finally { if (timer) clearTimeout(timer); }
      }
    }
    let interrupted = false;
    try { await ensureDevelopment(data, new InterruptedProcess(join(packageRoot, 'resources/server/AdaJob.exe')), controller.signal); }
    catch { interrupted = controller.signal.aborted; }
    assert.ok(interrupted, 'The bootstrap must stop during tool preparation, after source verification.');
    assert.ok(dispatched && cancelledProcess, 'Cancel the actual owned extraction process and wait until its job is released.');
    const stopped = JSON.parse(await readFile(join(data, 'development/bootstrap.json'), 'utf8'));
    assert.equal(stopped.phase, 'stopped'); assert.equal(stopped.commit, JSON.parse(manifest).commit);
    assert.ok(!(await readdir(join(data, 'development'))).some(name => name.startsWith('bootstrap-')), 'Released interrupted staging is removed.');
    const checkout = await ensureDevelopment(data, runner);
    const ready = JSON.parse(await readFile(join(data, 'development/bootstrap.json'), 'utf8'));
    assert.equal(ready.phase, 'ready'); assert.equal(ready.commit, stopped.commit);
    assert.equal(await readFile(join(data, 'owner-evidence.txt'), 'utf8'), 'Retain this owner evidence through interruption.');
    assert.equal(createHash('sha256').update(await readFile(join(installed, 'source/source.json'))).digest('hex'), before);
    assert.equal(checkout, join(data, 'development/checkout'));
    const report = { passed: true, checkedAt: new Date().toISOString(), package: packageRoot, actualMidBootstrapAbort: true,
      stoppedPhase: stopped.phase, retryPhase: ready.phase, cancelledOwnedExtractionProcess: cancelledProcess, commit: ready.commit, sourceBytes: ready.sourceBytes, toolBytes: ready.toolBytes,
      ownerEvidenceRetained: true, immutableInstalledSourceManifest: true, stagingRemoved: true, cleanWindowsVm: false,
      scope: 'Actual native process cancellation during compressed-tool preparation and successful retry using an untouched installed source bundle. Isolated owner data, no model inference or separate clean Windows VM.' };
    await mkdir('artifacts', { recursive: true }); await writeFile('artifacts/bootstrap-interruption.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
  } finally {
    assert.equal(dirname(root), resolve(tmpdir())); assert.ok(basename(root).startsWith('Ada interrupted bootstrap '));
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : 'Bootstrap acceptance failed.'); process.exitCode = 1; });
