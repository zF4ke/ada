import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveArtifactPython } from '../scripts/artifact-python.mjs';

test('explicit artifact Python is checked and returned without a developer-specific path', async () => {
  const seen = [];
  const result = await resolveArtifactPython(async (command, args) => {
    seen.push({ command, args });
    return { stdout: JSON.stringify({ executable: 'D:/Tools/Python312/python.exe', version: [3, 12] }) };
  }, 'D:/Tools/Python312/python.exe', 'win32');
  assert.equal(result, 'D:/Tools/Python312/python.exe');
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].args.slice(0, 1), ['-c']);
});

test('Windows discovery falls back from the launcher to a suitable PATH interpreter', async () => {
  const seen = [];
  const result = await resolveArtifactPython(async command => {
    seen.push(command);
    if (command === 'py') throw new Error('ENOENT');
    return { stdout: JSON.stringify({ executable: 'D:/Python/python.exe', version: [3, 11] }) };
  }, undefined, 'win32');
  assert.equal(result, 'D:/Python/python.exe');
  assert.deepEqual(seen, ['py', 'python']);
});

test('unsupported configured Python fails clearly while automatic discovery permits uv provisioning', async () => {
  const oldPython = async () => ({ stdout: JSON.stringify({ executable: '/usr/bin/python', version: [3, 9] }) });
  await assert.rejects(resolveArtifactPython(oldPython, '/usr/bin/python', 'linux'), /Python 3.10 or newer/);
  assert.equal(await resolveArtifactPython(oldPython, undefined, 'linux'), null);
});
