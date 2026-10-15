import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ExternalProjectCatalog, parseExternalProjects } from '../apps/server/src/toolkit/external-projects.ts';
import { launchExternalProject } from '../apps/server/src/toolkit/external-project-launch.ts';
import { parseExternalProjectAction } from '../packages/protocol/src/external-projects.ts';

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'Ada external project '));
  const source = join(root, 'Source folder'), installed = join(root, 'Installed app');
  await mkdir(source); await mkdir(installed); const executable = join(installed, 'Example.exe'); await writeFile(executable, 'disposable non-executable fixture');
  const project = { id: 'example', name: 'Example', purpose: 'Independent app', sourceRoot: source,
    launcher: { executable, arguments: ['literal space', '& not a shell command', '"quoted"'], cwd: installed }, capabilities: ['Inspect a project'], documentation: ['README.md'] };
  await writeFile(join(root, 'external-projects.json'), JSON.stringify({ version: 1, projects: [project] }));
  return { root, project };
}
test('external project catalog separates real source location from structured installed launcher', async () => {
  const { root, project } = await fixture();
  try {
    const catalog = new ExternalProjectCatalog(root, 'fixture-pc');
    const [entry] = await catalog.list();
    assert.equal(entry?.kind, 'external-project'); assert.equal(entry.host, 'fixture-pc');
    assert.equal(entry.sourceStatus, 'available'); assert.equal(entry.launchStatus, 'available');
    let dispatched: unknown;
    const result = await launchExternalProject(root, 'example', async (...args) => { dispatched = args; return 42; });
    assert.deepEqual(dispatched, [project.launcher.executable, project.launcher.arguments, project.launcher.cwd]);
    assert.deepEqual(result, { status: 'launched', path: project.launcher.executable, pid: 42 });
    await assert.rejects(launchExternalProject(root, 'unregistered', async () => { assert.fail('must not launch'); }), /not registered/);
    await rm(project.launcher.executable);
    const [missing] = await catalog.list(); assert.equal(missing?.sourceStatus, 'available'); assert.equal(missing.launchStatus, 'missing');
    await assert.rejects(launchExternalProject(root, 'example', async () => { assert.fail('must not launch'); }), /unavailable/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('external project registry rejects duplicate IDs, relative executables and escaping documentation', async () => {
  const { root, project } = await fixture();
  try {
    assert.throws(() => parseExternalProjects({ version: 1, projects: [project, project] }), /definition/);
    assert.throws(() => parseExternalProjects({ version: 1, projects: [{ ...project, launcher: { ...project.launcher, executable: 'example.exe' } }] }), /executable/);
    assert.throws(() => parseExternalProjects({ version: 1, projects: [{ ...project, documentation: ['../private'] }] }), /inside/);
    assert.throws(() => parseExternalProjectAction({ id: 'example', action: 'launch', executable: 'unregistered.exe' }), /registered/);
    assert.deepEqual(parseExternalProjectAction({ id: 'example', action: 'open-source' }), { id: 'example', action: 'open-source' });
  } finally { await rm(root, { recursive: true, force: true }); }
});
