import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findApplication } from '../apps/server/src/work/application-discovery.ts';
import { WindowsProcess, type ProcessRequest, type ProcessOutcome } from '../apps/server/src/work/process.ts';

test('application lookup verifies literal executable candidates and never invokes them', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'Ada app lookup '));
  try {
    const executable = join(directory, 'Fixture.exe'); await writeFile(executable, 'Not an executable; metadata only.');
    class Lookup extends WindowsProcess {
      requests: ProcessRequest[] = [];
      override async run(request: ProcessRequest): Promise<ProcessOutcome> {
        this.requests.push(request); assert.deepEqual(JSON.parse(request.input!.toString()), { query: 'Fixture.exe' });
        assert.ok(!request.arguments.some(argument => argument.includes('Fixture.exe')), 'Query must remain JSON data outside script source.');
        return { outcome: 'exited', started: true, released: true, exitCode: 0, stderr: '', outputBytes: 0, truncated: false,
          stdout: JSON.stringify({ candidates: [{ executable, name: 'Fixture', source: 'appx-manifest' }, { executable, name: 'Duplicate', source: 'path' },
            { executable: join(directory, 'missing.exe') }, { executable: join(directory, 'node.exe') }, { executable: 'relative.exe' }], coverage: ['path', 'app-paths', 'current-user-appx'], warnings: [] }) };
      }
    }
    const processes = new Lookup();
    const result = await findApplication('Fixture.exe', new AbortController().signal, async () => true, processes);
    assert.equal(result.outcome, 'succeeded'); assert.ok('applications' in result.value);
    assert.equal(result.value.applications?.length, 1); assert.equal(result.value.applications?.[0]?.executable, executable); assert.equal(result.value.launched, false);
    assert.equal(processes.requests.length, 1); assert.match(processes.requests[0]!.executable, /powershell\.exe$/i);
    await assert.rejects(findApplication('Fixture.exe', new AbortController().signal, async () => false, processes), /stopped/);
    for (const query of ['x', '$(bad)', 'a;b', 'C:/App', '../App', '*']) await assert.rejects(findApplication(query, new AbortController().signal, async () => true, processes), /short app/);
    assert.equal(processes.requests.length, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('incomplete lookup and unconfirmed cleanup never become an empty successful inventory', async () => {
  class Lookup extends WindowsProcess {
    released = false;
    override async run(): Promise<ProcessOutcome> { return { outcome: 'uncertain', started: true, released: this.released, exitCode: null, stdout: '', stderr: '', outputBytes: 0, truncated: true }; }
  }
  const processes = new Lookup();
  assert.equal((await findApplication('Paint', new AbortController().signal, async () => true, processes)).released, false);
  processes.released = true;
  const result = await findApplication('Paint', new AbortController().signal, async () => true, processes);
  assert.equal(result.outcome, 'failed'); assert.ok('error' in result.value);
});
