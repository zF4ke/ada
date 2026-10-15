import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, symlink, rm, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { InstalledSkills } from '../apps/server/src/work/skills.ts';
import { LocalTools, workTools } from '../apps/server/src/work/tools.ts';

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'Ada installed skills ')), data = join(directory, 'data'), home = join(directory, 'home'), project = join(directory, 'project');
  await Promise.all([data, home, project].map(path => mkdir(path)));
  const skills = new InstalledSkills(data, { home, codexHome: undefined });
  return { directory, data, home, project, skills, async close() {
    assert.equal(dirname(resolve(directory)), resolve(tmpdir())); assert.ok(basename(directory).startsWith('Ada installed skills '));
    await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } };
}
async function install(path: string, name: string, body = 'PRIVATE_SKILL_BODY', description = 'Useful installed instructions.') {
  await mkdir(path, { recursive: true });
  await writeFile(join(path, 'SKILL.md'), `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n${body}`);
  return path;
}

test('skills catalog discovers project and global conventions without injecting bodies or hiding name collisions', async () => {
  const f = await fixture();
  try {
    await install(join(f.project, '.agents', 'skills', 'shared'), 'same-name');
    await install(join(f.home, '.codex', 'skills', 'shared'), 'same-name');
    await install(join(f.home, '.claude', 'skills', 'other'), 'claude');
    await install(join(f.home, '.agents', 'skills', 'shared-other'), 'agents');
    await install(join(f.home, '.config', 'agents', 'skills', 'universal'), 'universal');
    const codexHome = join(f.directory, 'custom-codex');
    await install(join(codexHome, 'skills', 'custom'), 'codex-home');
    const catalog = await new InstalledSkills(f.data, { home: f.home, codexHome }).catalog([f.project]);
    assert.equal(catalog.errors.length, 0); assert.equal(catalog.skills.length, 6);
    const same = catalog.skills.filter(skill => skill.name === 'same-name');
    assert.equal(same.length, 2); assert.notEqual(same[0]!.id, same[1]!.id);
    assert.deepEqual(new Set(same.map(skill => skill.scope)), new Set(['project', 'global']));
    assert.ok(!JSON.stringify(catalog).includes('PRIVATE_SKILL_BODY'));
    assert.match(catalog.authority, /Owner requests/);
    const read = await f.skills.read([f.project], same[0]!.id);
    assert.match(read.text, /PRIVATE_SKILL_BODY/); assert.equal(read.complete, true);
  } finally { await f.close(); }
});

test('skills metadata uses YAML semantics and isolates invalid manifests and configuration', async () => {
  const f = await fixture();
  try {
    const root = join(f.project, '.claude', 'skills');
    await install(join(root, 'valid'), 'first');
    await writeFile(join(root, 'valid', 'SKILL.md'), '\uFEFF---\nname: "design: review"\ndescription: >-\n  Review components\n  and spacing.\n---\nBody');
    await install(join(root, 'invalid'), 'invalid');
    await writeFile(join(root, 'invalid', 'SKILL.md'), '---\nname: [not, a, string]\ndescription: yes\n---\nBody');
    await writeFile(join(f.data, 'skills.json'), '{"version":1,"roots":["relative/path"]}');
    const catalog = await f.skills.catalog([f.project]);
    assert.equal(catalog.skills.length, 1); assert.equal(catalog.skills[0]!.name, 'design: review');
    assert.equal(catalog.skills[0]!.description, 'Review components and spacing.');
    assert.equal(catalog.errors.length, 2); assert.ok(catalog.errors.some(error => error.path.endsWith('skills.json')));
    await assert.rejects(f.skills.catalog(['relative-project']), /absolute known project/);
  } finally { await f.close(); }
});

test('skills.sh junction installs have exact canonical identities and references cannot escape the selected skill', async () => {
  const f = await fixture();
  try {
    const original = await install(join(f.directory, 'packages', 'design'), 'design');
    const root = join(f.home, '.agents', 'skills'); await mkdir(root, { recursive: true });
    await symlink(original, join(root, 'linked'), 'junction');
    await symlink(original, join(root, 'alias'), 'junction');
    await mkdir(join(original, 'references')); await writeFile(join(original, 'references', 'spacing.md'), 'Keep consistent spacing.');
    await symlink(join(original, 'references'), join(original, 'inside'), 'junction');
    const outside = join(f.directory, 'outside'); await mkdir(outside); await writeFile(join(outside, 'secret.md'), 'OUTSIDE_CANARY');
    await symlink(outside, join(original, 'outside'), 'junction');
    const catalog = await f.skills.catalog([]); assert.equal(catalog.skills.length, 1);
    const skill = catalog.skills[0]!; assert.equal(skill.directory.toLowerCase(), original.toLowerCase());
    assert.equal((await f.skills.read([], skill.id, 'inside/spacing.md')).text, 'Keep consistent spacing.');
    await assert.rejects(f.skills.read([], skill.id, 'outside/secret.md'), /links must stay inside/);
    await assert.rejects(f.skills.read([], skill.id, '../outside/secret.md'), /must stay inside/);
    await assert.rejects(f.skills.read([], skill.id, join(outside, 'secret.md')), /relative text reference/);
    await assert.rejects(f.skills.read([], 'a'.repeat(64)), /Refresh list_skills/);
    await assert.rejects(f.skills.read([], skill.id, 'missing.md'), /ENOENT/);
    await assert.rejects(f.skills.read([], skill.id, 'references'), /rather than a directory/);
  } finally { await f.close(); }
});

test('progressive skill reads preserve UTF-8 boundaries and reject binary or invalid text', async () => {
  const f = await fixture();
  try {
    const path = await install(join(f.project, '.agents', 'skills', 'text'), 'text');
    const expected = '\uFEFFaα🙂b日本語\nEnd'; await writeFile(join(path, 'unicode.md'), expected);
    await writeFile(join(path, 'asset.png'), Buffer.from([137, 80, 78, 71, 0, 255]));
    await writeFile(join(path, 'invalid.txt'), Buffer.from([0xff, 0xff]));
    const id = (await f.skills.catalog([f.project])).skills[0]!.id;
    let offset = 0, text = '';
    for (let count = 0; count < 30; count++) {
      const part = await f.skills.read([f.project], id, 'unicode.md', offset, 4); text += part.text;
      assert.ok(part.nextOffset > offset || part.complete); offset = part.nextOffset;
      if (part.complete) break;
    }
    assert.equal(text, expected); assert.equal(offset, Buffer.byteLength(expected));
    await assert.rejects(f.skills.read([f.project], id, 'unicode.md', 2), /not valid UTF-8/);
    await assert.rejects(f.skills.read([f.project], id, 'asset.png'), /binary/);
    await assert.rejects(f.skills.read([f.project], id, 'invalid.txt'), /not valid UTF-8/);
    await assert.rejects(f.skills.read([f.project], id, 'unicode.md', 1000), /past the end/);
    const end = await f.skills.read([f.project], id, 'unicode.md', offset); assert.equal(end.text, ''); assert.equal(end.complete, true);
  } finally { await f.close(); }
});

test('catalog reload sees changed packages, retargeted links, removed skills and configured roots', async () => {
  const f = await fixture();
  try {
    const root = join(f.home, '.codex', 'skills'); await mkdir(root, { recursive: true });
    const first = await install(join(f.directory, 'one'), 'one'), second = await install(join(f.directory, 'two'), 'two');
    const link = join(root, 'installed'); await symlink(first, link, 'junction');
    const old = (await f.skills.catalog([])).skills[0]!;
    await writeFile(join(first, 'SKILL.md'), '---\nname: one\ndescription: Updated instructions.\n---\nUpdated body');
    await assert.rejects(f.skills.read([], old.id), /changed or is no longer/);
    const updated = (await f.skills.catalog([])).skills[0]!; assert.notEqual(updated.id, old.id);
    await rm(link); await symlink(second, link, 'junction');
    await assert.rejects(f.skills.read([], updated.id), /changed or is no longer/);
    assert.equal((await f.skills.catalog([])).skills[0]!.name, 'two');
    const extraRoot = join(f.directory, 'extra'); await install(join(extraRoot, 'extra-skill'), 'configured');
    await writeFile(join(f.data, 'skills.json'), JSON.stringify({ version: 1, roots: [extraRoot] }));
    const configured = await f.skills.catalog([]); assert.equal(configured.skills.length, 2); assert.equal(configured.skills.find(skill => skill.name === 'configured')!.scope, 'configured');
    await rm(link); assert.equal((await f.skills.catalog([])).skills.length, 1);
    await writeFile(join(f.data, 'skills.json'), JSON.stringify({ version: 1, roots: [] })); assert.equal((await f.skills.catalog([])).skills.length, 0);
  } finally { await f.close(); }
});

test('catalog identity covers a long manifest body even when metadata, size and timestamp stay unchanged', async () => {
  const f = await fixture();
  try {
    const path = await install(join(f.project, '.agents', 'skills', 'long'), 'long', 'x'.repeat(70000) + 'A');
    const manifest = join(path, 'SKILL.md'), before = await stat(manifest), old = (await f.skills.catalog([f.project])).skills[0]!;
    const text = await readFile(manifest, 'utf8'); await writeFile(manifest, text.slice(0, -1) + 'B'); await utimes(manifest, before.atime, before.mtime);
    const changed = (await f.skills.catalog([f.project])).skills[0]!; assert.notEqual(changed.manifestHash, old.manifestHash); assert.notEqual(changed.id, old.id);
    await assert.rejects(f.skills.read([f.project], old.id), /Refresh list_skills/);
  } finally { await f.close(); }
});

test('broken installed links return local discovery errors and valid siblings still work', async () => {
  const f = await fixture();
  try {
    const root = join(f.home, '.agents', 'skills'); await install(join(root, 'valid'), 'valid');
    const missing = join(f.directory, 'removed-package'); await mkdir(missing); await symlink(missing, join(root, 'broken'), 'junction'); await rm(missing, { recursive: true });
    const catalog = await f.skills.catalog([]); assert.deepEqual(catalog.skills.map(skill => skill.name), ['valid']);
    assert.equal(catalog.errors.length, 1); assert.ok(catalog.errors[0]!.path.endsWith('broken'));
  } finally { await f.close(); }
});

test('discovery stays within known roots and bounded nesting, skipping a skill body subtree', async () => {
  const f = await fixture();
  try {
    const root = join(f.project, '.agents', 'skills');
    await install(join(root, 'package', 'skills', 'nested'), 'nested');
    await install(join(root, 'too', 'deep', 'to', 'find'), 'too-deep');
    await install(join(root, 'parent'), 'parent'); await install(join(root, 'parent', 'nested'), 'shadowed');
    await install(join(root, 'node_modules', 'hidden'), 'node-modules');
    await install(join(f.home, 'documents', 'irrelevant'), 'profile-spam');
    const catalog = await f.skills.catalog([f.project]); assert.deepEqual(catalog.skills.map(skill => skill.name), ['nested', 'parent']);
    const controller = new AbortController(); controller.abort(); await assert.rejects(f.skills.catalog([f.project], controller.signal), /aborted/);
  } finally { await f.close(); }
});

test('work tools admit installed skill reads, enforce schemas and retain real read failures', async () => {
  const f = await fixture(), tools = new LocalTools(f.data), taskId = randomUUID();
  try {
    const original = await install(join(f.project, '.agents', 'skills', 'adapter'), 'adapter');
    const args = { project: f.project };
    assert.deepEqual(await tools.prepare(taskId, 'list_skills', args), [{ key: 'skills', mode: 'read' }]);
    await assert.rejects(tools.prepare(taskId, 'list_skills', {}), /does not match/);
    const listed = await tools.execute(taskId, randomUUID(), 'list_skills', args, new AbortController().signal, async () => true);
    assert.equal(listed.outcome, 'succeeded');
    const skills = (listed.value as { skills: { id: string; directory: string }[] }).skills;
    const own = skills.find(skill => skill.directory.toLowerCase() === original.toLowerCase())!; assert.ok(own);
    const request = { ...args, id: own.id, path: 'SKILL.md', offset: 0, length: 128 };
    assert.deepEqual(await tools.prepare(taskId, 'read_skill', request), [{ key: 'skills', mode: 'read' }]);
    const read = await tools.execute(taskId, randomUUID(), 'read_skill', request, new AbortController().signal, async () => true);
    assert.equal(read.outcome, 'succeeded'); assert.match((read.value as { text: string }).text, /name: "adapter"/);
    const failed = await tools.execute(taskId, randomUUID(), 'read_skill', { ...request, path: '../elsewhere' }, new AbortController().signal, async () => true);
    assert.equal(failed.outcome, 'failed'); assert.equal(failed.released, true);
    const stopped = await tools.execute(taskId, randomUUID(), 'list_skills', args, new AbortController().signal, async () => false); assert.equal(stopped.outcome, 'cancelled');
    assert.ok(workTools.find(tool => tool.function.name === 'read_skill'));
    const source = await readFile(join(process.cwd(), 'resources', 'prompts', 'work.md'), 'utf8'); assert.match(source, /list_skills/); assert.match(source, /read_skill/);
  } finally { await tools.close(); await f.close(); }
});

test('skill reads reject a manifest changed after catalog discovery, including reads of references', async () => {
  for (const path of ['SKILL.md', 'reference.md']) {
    const f = await fixture();
    try {
      const directory = await install(join(f.project, '.agents', 'skills', 'raced'), 'raced', 'OLD_BODY');
      const manifest = join(directory, 'SKILL.md'), original = await readFile(manifest, 'utf8');
      await writeFile(join(directory, 'reference.md'), 'Relevant reference.');
      const id = (await f.skills.catalog([f.project])).skills[0]!.id;
      class ChangedAfterCatalog extends InstalledSkills {
        override async catalog(projects: string[], signal = new AbortController().signal) {
          const value = await super.catalog(projects, signal);
          await writeFile(manifest, original.replace('OLD_BODY', 'NEW_BODY')); return value;
        }
      }
      await assert.rejects(new ChangedAfterCatalog(f.data, { home: f.home, codexHome: undefined }).read([f.project], id, path), /changed during reading.*Refresh list_skills/);
    } finally { await f.close(); }
  }
});

test('skill reference reads revalidate the package after reading rather than returning a stale instruction identity', async () => {
  const f = await fixture(), filesystem = require('node:fs/promises') as typeof import('node:fs/promises'), originalOpen = filesystem.open;
  try {
    const directory = await install(join(f.project, '.agents', 'skills', 'raced'), 'raced', 'OLD_BODY');
    const manifest = join(directory, 'SKILL.md'), reference = join(directory, 'reference.md'), original = await readFile(manifest, 'utf8');
    await writeFile(reference, 'Relevant reference.');
    const id = (await f.skills.catalog([f.project])).skills[0]!.id;
    filesystem.open = async (...args) => {
      const file = await originalOpen(...args);
      if (String(args[0]).toLowerCase() === reference.toLowerCase()) await writeFile(manifest, original.replace('OLD_BODY', 'NEW_BODY'));
      return file;
    };
    await assert.rejects(f.skills.read([f.project], id, 'reference.md'), /changed during reading.*Refresh list_skills/);
  } finally { filesystem.open = originalOpen; await f.close(); }
});

test('cancelling a final configured root during manifest hashing rejects discovery instead of returning a local error', async () => {
  const f = await fixture(), filesystem = require('node:fs/promises') as typeof import('node:fs/promises'), originalOpen = filesystem.open;
  try {
    const root = join(f.directory, 'configured'), directory = await install(join(root, 'large'), 'large', 'x'.repeat(70000)), manifest = join(directory, 'SKILL.md');
    await writeFile(join(f.data, 'skills.json'), JSON.stringify({ version: 1, roots: [root] }));
    const controller = new AbortController();
    filesystem.open = async (...args) => {
      const file = await originalOpen(...args);
      if (String(args[0]).toLowerCase() === manifest.toLowerCase()) controller.abort();
      return file;
    };
    await assert.rejects(f.skills.catalog([], controller.signal), /aborted/);
    assert.equal(controller.signal.aborted, true);
  } finally { filesystem.open = originalOpen; await f.close(); }
});

test('skill tool adapter returns cancellation when discovery completes as the task stops', async () => {
  const f = await fixture(), tools = new LocalTools(f.data), originalCatalog = InstalledSkills.prototype.catalog;
  try {
    const controller = new AbortController();
    InstalledSkills.prototype.catalog = async () => {
      controller.abort(); return { roots: [], skills: [], errors: [], runtime: { available: false, reason: 'Fixture runtime unavailable.' }, authority: 'Fixture result completed as Stop arrived.' };
    };
    const result = await tools.execute(randomUUID(), randomUUID(), 'list_skills', { project: f.project }, controller.signal, async () => true);
    assert.equal(result.outcome, 'cancelled'); assert.equal(result.released, true); assert.match((result.value as { error: string }).error, /aborted/);
  } finally { InstalledSkills.prototype.catalog = originalCatalog; await tools.close(); await f.close(); }
});
test('skill reference reads identify their observed file revision even when the manifest and byte size are unchanged', async () => {
  const f = await fixture();
  try {
    const directory = await install(join(f.project, '.agents', 'skills', 'revision'), 'revision');
    const reference = join(directory, 'reference.md');
    await writeFile(reference, 'abcdef');
    const id = (await f.skills.catalog([f.project])).skills[0]!.id;
    const first = await f.skills.read([f.project], id, 'reference.md', 0, 4);
    const same = await f.skills.read([f.project], id, 'reference.md', 4, 4);
    assert.equal(first.fileVersion, same.fileVersion);
    assert.match(first.fileVersion, /^[a-f0-9]{64}$/);
    await writeFile(reference, 'uvwxyz');
    await utimes(reference, new Date('2026-01-01'), new Date('2026-01-02'));
    const changed = await f.skills.read([f.project], id, 'reference.md', 4, 4);
    assert.equal(changed.id, first.id);
    assert.equal(changed.bytes, first.bytes);
    assert.notEqual(changed.fileVersion, first.fileVersion);
  } finally { await f.close(); }
});
