import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PersonalSource, personalRepository } from '../apps/server/src/self-change/personal-source.ts';
import { sourceCheckout } from '../apps/server/src/self-change/source-checkout.ts';

test('manual and local source choices retain dirty checkouts and never publish or fetch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada personal source ')), calls: string[][] = [];
  try {
    const checkout = join(root, 'my checkout'); await mkdir(join(checkout, '.git'), { recursive: true });
    await writeFile(join(checkout, 'package.json'), '{"name":"ada"}');
    await writeFile(join(checkout, 'unfinished.txt'), 'my uncommitted work');
    const source = new PersonalSource(root, async args => { calls.push(args); return 'gh fixture'; });
    assert.equal((await source.state()).configuration.mode, 'local');
    await source.command({ action: 'configure', mode: 'manual', repository: 'https://github.com/owner/personal-ada.git', checkout });
    assert.equal((await source.read()).repository, 'https://github.com/owner/personal-ada');
    assert.equal(await sourceCheckout(root, {}, root), checkout);
    await source.command({ action: 'configure', mode: 'local', repository: null, checkout });
    assert.equal((await source.read()).repository, null);
    assert.equal(await readFile(join(checkout, 'unfinished.txt'), 'utf8'), 'my uncommitted work');
    assert.ok(calls.every(args => JSON.stringify(args) === '["--version"]'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('source URLs reject credentials, shell text, traversal and unsupported hosts', () => {
  for (const value of ['https://token@github.com/user/ada', 'https://github.com/user/ada?token=secret', 'https://github.com/user/ada/tree/main', 'https://example.com/user/ada', 'https://github.com/user/..', '$(whoami)', '--upload-pack=bad']) assert.throws(() => personalRepository(value));
  assert.equal(personalRepository('https://github.com/Owner/repo/'), 'https://github.com/Owner/repo');
});

test('CLI fork creation uses the authenticated account and verifies the returned identity before linking', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada CLI fork ')), calls: string[][] = [];
  try {
    const source = new PersonalSource(root, async args => {
      calls.push(args);
      if (args[0] === '--version') return 'gh fixture';
      if (args[1] === 'user') return '{"login":"fixture-owner"}';
      if (args[1] === 'repos/fixture-owner/my-ada') throw new Error('Not Found (HTTP 404)');
      return JSON.stringify({ html_url: 'https://github.com/fixture-owner/my-ada', fork: true, parent: { full_name: 'zF4ke/ada' }, owner: { login: 'fixture-owner' } });
    });
    const checkout = join(root, 'checkout'); await mkdir(join(checkout, '.git'), { recursive: true });
    await writeFile(join(checkout, 'package.json'), '{"name":"ada"}');
    await source.command({ action: 'configure', mode: 'local', repository: null, checkout });
    const result = await source.command({ action: 'create-fork', name: 'my-ada' });
    assert.equal(result.configuration.checkout, checkout);
    assert.equal(result.configuration.repository, 'https://github.com/fixture-owner/my-ada');
    assert.deepEqual(calls.find(args => args.includes('POST')), ['api', 'repos/zF4ke/ada/forks', '--method', 'POST', '-f', 'name=my-ada', '-F', 'default_branch_only=false']);
    const before = await readFile(join(root, 'personal-source.json'), 'utf8');
    const wrongAccount = new PersonalSource(root, async args => args[1] === 'user' ? '{"login":"fixture-owner"}' : '{"fork":true,"owner":{"login":"different"},"parent":{"full_name":"zF4ke/ada"}}');
    await assert.rejects(() => wrongAccount.command({ action: 'create-fork', name: 'another' }), /not confirmed/);
    assert.equal(await readFile(join(root, 'personal-source.json'), 'utf8'), before);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('CLI retries link an already created fork and never create after an access or network failure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada existing fork ')), calls: string[][] = [];
  try {
    const source = new PersonalSource(root, async args => {
      calls.push(args);
      if (args[0] === '--version') return 'gh fixture';
      if (args[1] === 'user') return '{"login":"fixture-owner"}';
      return JSON.stringify({ html_url: 'https://github.com/fixture-owner/my-ada', fork: true, parent: { full_name: 'zF4ke/ada' }, owner: { login: 'fixture-owner' } });
    });
    await source.command({ action: 'create-fork', name: 'my-ada' });
    assert.ok(!calls.some(args => args.includes('POST')));
    const denied = new PersonalSource(root, async args => args[1] === 'user' ? '{"login":"fixture-owner"}' : Promise.reject(new Error('Forbidden (HTTP 403)')));
    await assert.rejects(() => denied.command({ action: 'create-fork', name: 'other-ada' }), /HTTP 403/);
    assert.equal((await source.read()).repository, 'https://github.com/fixture-owner/my-ada');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('failed CLI authentication and invalid checkouts preserve earlier configuration', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada fork failure '));
  try {
    const source = new PersonalSource(root, async () => { throw new Error('No authenticated account.'); });
    assert.equal((await source.state()).githubCli, false);
    await assert.rejects(() => source.command({ action: 'create-fork', name: 'ada' }), /No authenticated/);
    await assert.rejects(() => source.command({ action: 'configure', mode: 'local', repository: null, checkout: root }));
    assert.deepEqual(await source.read(), { version: 1, mode: 'local', repository: null });
  } finally { await rm(root, { recursive: true, force: true }); }
});
