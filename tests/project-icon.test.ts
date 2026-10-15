import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readProjectIcon } from '../apps/desktop/src/project-icon.ts';

test('project branding follows build metadata and favicon declarations without launching the app', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada project icons '));
  try {
    await mkdir(join(root, 'public')); await mkdir(join(root, 'assets'));
    await writeFile(join(root, 'assets/icon.png'), 'fallback');
    await writeFile(join(root, 'public/custom.ico'), 'declared');
    await writeFile(join(root, 'package.json'), JSON.stringify({ build: { win: { icon: 'public/custom.ico' } } }));
    assert.equal(await readProjectIcon(root), `data:image/x-icon;base64,${Buffer.from('declared').toString('base64')}`);
    await writeFile(join(root, 'package.json'), '{}');
    await writeFile(join(root, 'index.html'), '<link href="/custom.ico" rel="icon">');
    assert.equal(await readProjectIcon(root), `data:image/x-icon;base64,${Buffer.from('declared').toString('base64')}`);
    await rm(join(root, 'index.html')); await rm(join(root, 'public/custom.ico'));
    assert.equal(await readProjectIcon(root), `data:image/png;base64,${Buffer.from('fallback').toString('base64')}`);
    await rm(join(root, 'assets/icon.png')); assert.equal(await readProjectIcon(root), undefined);
  } finally { assert.equal(resolve(root, '..'), resolve(tmpdir())); await rm(root, { recursive: true, force: true }); }
});

test('icon discovery ignores escaping paths, oversized files and unavailable roots', async () => {
  const root = await mkdtemp(join(tmpdir(), 'Ada icon bounds '));
  try {
    await mkdir(join(root, 'source'));
    await writeFile(join(root, 'outside.png'), 'outside');
    await writeFile(join(root, 'source/package.json'), JSON.stringify({ build: { win: { icon: '../outside.png' } } }));
    assert.equal(await readProjectIcon(join(root, 'source')), undefined);
    await writeFile(join(root, 'source/favicon.png'), Buffer.alloc(512_001));
    assert.equal(await readProjectIcon(join(root, 'source')), undefined);
    assert.equal(await readProjectIcon(join(root, 'missing')), undefined);
    assert.equal(await readProjectIcon(null), undefined);
  } finally { assert.equal(resolve(root, '..'), resolve(tmpdir())); await rm(root, { recursive: true, force: true }); }
});
