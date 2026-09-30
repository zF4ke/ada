import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, readFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, basename } from 'node:path';
import { WindowsProcess, processEnvironment } from '../apps/server/src/work/process.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada process café '));
  return { directory, process: new WindowsProcess(resolve('dist/server/AdaJob.exe')),
    request: (script: string) => ({ attempt: randomUUID(), executable: process.execPath, arguments: ['-e', script], cwd: directory }),
    async close() {
      assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada process café '));
      await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } };
}
const exists = (path: string) => access(path).then(() => true, () => false);
test('a task build receives its own installation data directory through the real process boundary', async () => {
  const f = await fixture();
  try {
    const environment = processEnvironment(f.directory);
    const result = await f.process.run({ ...f.request("process.stdout.write(process.env.ADA_DATA_DIR || 'missing');"), environment }, new AbortController().signal, async () => true);
    assert.equal(result.outcome, 'exited'); assert.equal(result.exitCode, 0); assert.equal(result.released, true);
    assert.equal(result.stdout, f.directory, 'Packaging and evaluators must not fall back to the unrelated default owner installation.');
    assert.equal(processEnvironment().ADA_DATA_DIR, undefined, 'No implicit installation identity is copied from the parent.');
  } finally { await f.close(); }
});
async function until(predicate: () => Promise<boolean>) {
  const deadline = Date.now() + 5000;
  while (!await predicate()) { if (Date.now() >= deadline) throw new Error('Fixture did not start.'); await new Promise(resolve => setTimeout(resolve, 20)); }
}

test('native process helper preserves arguments, Unicode and separate output, with verified job cleanup', { timeout: 15000 }, async () => {
  const f = await fixture();
  try {
    const request = f.request("process.stdout.write(JSON.stringify(process.argv.slice(1))); process.stderr.write('café 日本語');");
    request.arguments.push('with space', 'a"b', 'end\\', '日本語');
    const result = await f.process.run(request, new AbortController().signal, async () => true);
    assert.equal(result.error, undefined); assert.equal(result.outcome, 'exited'); assert.equal(result.exitCode, 0);
    assert.equal(result.released, true); assert.equal(result.started, true);
    assert.deepEqual(JSON.parse(result.stdout), ['with space', 'a"b', 'end\\', '日本語']);
    assert.equal(result.stderr, 'café 日本語');
  } finally { await f.close(); }
});

test('cancellation during prepared admission prevents the first command effect', { timeout: 15000 }, async () => {
  const f = await fixture();
  try {
    const controller = new AbortController();
    const result = await f.process.run(f.request("require('node:fs').writeFileSync('should-not-exist','bad')"), controller.signal, async () => {
      controller.abort(); return true;
    });
    assert.equal(result.outcome, 'cancelled'); assert.equal(result.started, false); assert.equal(result.released, true);
    assert.equal(await exists(join(f.directory, 'should-not-exist')), false);
  } finally { await f.close(); }
});

test('a root exit does not complete work while its descendant can still write', { timeout: 15000 }, async () => {
  const f = await fixture();
  try {
    const script = "setTimeout(()=>require('node:fs').writeFileSync('descendant-finished','yes'),350)";
    const root = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(script)}],{stdio:'ignore',detached:true}).unref();`;
    const result = await f.process.run(f.request(root), new AbortController().signal, async () => true);
    assert.equal(result.outcome, 'exited'); assert.equal(result.released, true);
    assert.equal(await readFile(join(f.directory, 'descendant-finished'), 'utf8'), 'yes');
  } finally { await f.close(); }
});

test('stopping an owned tree prevents later descendant writes before resources are released', { timeout: 15000 }, async () => {
  const f = await fixture(), controller = new AbortController();
  try {
    const descendant = "setInterval(()=>require('node:fs').appendFileSync('writes','x'),20)";
    const root = `require('node:child_process').spawn(process.execPath,['-e',${JSON.stringify(descendant)}],{stdio:'ignore',detached:true}).unref();`;
    const running = f.process.run(f.request(root), controller.signal, async () => true);
    await until(() => exists(join(f.directory, 'writes'))); controller.abort();
    const result = await running;
    assert.equal(result.outcome, 'cancelled'); assert.equal(result.released, true);
    const last = await readFile(join(f.directory, 'writes'), 'utf8');
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(await readFile(join(f.directory, 'writes'), 'utf8'), last);
  } finally { controller.abort(); await f.close(); }
});

test('bounded output retention keeps draining both streams and does not pass server credentials', { timeout: 15000 }, async () => {
  const f = await fixture();
  const previous = process.env.ADA_FIXTURE_SECRET; process.env.ADA_FIXTURE_SECRET = 'do-not-inherit';
  try {
    const runner = new WindowsProcess(resolve('dist/server/AdaJob.exe'), 1024);
    const result = await runner.run(f.request("if(process.env.ADA_FIXTURE_SECRET)process.exit(17); process.stdout.write('a'.repeat(200000)); process.stderr.write('b'.repeat(200000));"), new AbortController().signal, async () => true);
    assert.equal(result.exitCode, 0); assert.equal(result.outputBytes, 400000); assert.equal(result.truncated, true);
    assert.equal(result.stdout.length + result.stderr.length, 1024); assert.equal(result.released, true);
  } finally { if (previous === undefined) delete process.env.ADA_FIXTURE_SECRET; else process.env.ADA_FIXTURE_SECRET = previous; await f.close(); }
});
