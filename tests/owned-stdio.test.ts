import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve, basename } from 'node:path';
import { spawn } from 'node:child_process';
import { OwnedStdio } from '../apps/server/src/work/owned-stdio.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada owned stdio '));
  return { directory, async close() {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada owned stdio '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}
async function until(predicate: () => Promise<boolean>) {
  const deadline = Date.now() + 5000;
  while (!await predicate()) { if (Date.now() > deadline) throw new Error('Owned process fixture did not reach its expected state.'); await new Promise(resolve => setTimeout(resolve, 20)); }
}
test('owned stdio preserves interactive Unicode frames and confirms cleanup when closed', async () => {
  const f = await fixture();
  const owned = new OwnedStdio({ executable: process.execPath, arguments: ['-e', "process.stdin.on('data',bytes=>process.stdout.write(bytes)); process.stderr.write('stderr marker');"], cwd: f.directory });
  let output = '', error = ''; owned.stdout.setEncoding('utf8'); owned.stderr.setEncoding('utf8');
  owned.stdout.on('data', value => { output += value; }); owned.stderr.on('data', value => { error += value; });
  owned.stdin.on('error', () => {});
  const exited = new Promise(resolve => owned.once('close', resolve));
  try {
    owned.stdin.write('café 日本語\n');
    await until(async () => output === 'café 日本語\n');
    owned.stdin.write('second\n');
    await until(async () => output.endsWith('second\n'));
    owned.stdin.end(); await exited;
    assert.equal(owned.released(), true); assert.equal(error, 'stderr marker');
  } finally { owned.kill(); await exited; await f.close(); }
});
test('abrupt stdio owner death ends its job and prevents later descendant effects', async () => {
  const f = await fixture();
  const host = spawn(process.execPath, [join(__dirname, 'stdio-owner-crash.cjs'), f.directory], { windowsHide: true, stdio: 'ignore' });
  const exited = new Promise(resolve => host.once('exit', resolve));
  const file = join(f.directory, 'descendant-writes');
  try {
    await until(async () => (await readFile(file, 'utf8').catch(() => '')).length > 2);
    host.kill(); await exited;
    await new Promise(resolve => setTimeout(resolve, 250));
    const stopped = await readFile(file, 'utf8');
    await new Promise(resolve => setTimeout(resolve, 200));
    assert.equal(await readFile(file, 'utf8'), stopped);
  } finally { host.kill(); await exited; await f.close(); }
});
