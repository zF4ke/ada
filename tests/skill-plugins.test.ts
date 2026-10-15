import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, symlink, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { InstalledSkills } from '../apps/server/src/work/skills.ts';
import { inspectSkillRuntime, loadWorkspaceDependencies } from '../apps/server/src/work/skill-runtime.ts';

async function fixture(work: (value: { root: string; home: string; data: string; skills: InstalledSkills }) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'ada-native-skills-')), home = join(root, 'home'), data = join(root, 'data');
  await mkdir(home); await mkdir(data);
  try { await work({ root, home, data, skills: new InstalledSkills(data, { home, codexHome: undefined }) }); }
  finally { await rm(root, { recursive: true, force: true }); }
}
async function put(path: string, text: string) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, text); }
async function plugin(home: string, version: string, paths: unknown = './skills/') {
  const root = join(home, '.codex', 'plugins', 'cache', 'openai-bundled', 'computer-use', version);
  await put(join(root, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'computer-use', version, license: 'MIT', skills: paths }));
  await put(join(root, 'skills', 'computer-use', 'SKILL.md'), '---\nname: computer-use\ndescription: Control Windows applications.\n---\nPRIVATE_NATIVE_SKILL_BODY\nRead ../../docs/api.md.');
  await put(join(root, 'docs', 'api.md'), 'Supported runtime API reference.');
  return root;
}
async function runtime(root: string) {
  const pythonBinary = process.platform === 'win32' ? join(root, 'venv', 'Scripts', 'python.exe') : join(root, 'venv', 'bin', 'python');
  await put(join(root, 'runtime.json'), JSON.stringify({ version: 1, backend: 'python-artifacts', pythonBinary, pythonVersion: '3.13.0', packages: { 'python-docx': '1.2.0' } }));
  await put(pythonBinary, 'fixture Python');
  const packages = join(root, 'venv', process.platform === 'win32' ? 'Lib' : 'lib/python3.13', 'site-packages');
  for (const name of ['docx', 'reportlab', 'pypdf', 'xlsxwriter', 'openpyxl', 'pptx', 'pypdfium2']) await mkdir(join(packages, name), { recursive: true });
  await put(join(root, 'render-artifact.py'), 'fixture renderer');
  return root;
}

test('native plugin discovery selects the newest cached version and exposes requirements without bodies', async () => fixture(async f => {
  await plugin(f.home, '1.9'); const newest = await plugin(f.home, '1.10');
  await put(join(f.data, 'skills', 'portable', 'SKILL.md'), '---\nname: portable\ndescription: Portable recipe.\n---\nPRIVATE_PORTABLE_BODY');
  const listed = await f.skills.catalog([]);
  assert.equal(listed.skills.length, 2); assert.equal(listed.errors.length, 0);
  assert.doesNotMatch(JSON.stringify(listed), /PRIVATE_NATIVE_SKILL_BODY|PRIVATE_PORTABLE_BODY/);
  const native = listed.skills.find(item => item.name === 'computer-use')!;
  assert.equal(native.scope, 'plugin'); assert.equal(native.plugin?.version, '1.10'); assert.equal(native.plugin?.license, 'MIT');
  assert.equal(native.compatibility.status, 'requires-runtime'); assert.ok(native.compatibility.requirements.includes('@oai/sky'));
  assert.equal(listed.skills.find(item => item.name === 'portable')?.scope, 'ada');
  const read = await f.skills.read([], native.id);
  assert.match(read.text, /PRIVATE_NATIVE_SKILL_BODY/); assert.equal(read.plugin?.directory, await realpath(newest));
  const reference = await f.skills.read([], native.id, '../../docs/api.md');
  assert.equal(reference.text, 'Supported runtime API reference.');
  await assert.rejects(f.skills.read([], native.id, '../../../outside.md'), /stay inside/);
}));

test('plugin references cannot follow links outside their package or trust escaping manifest roots', async () => fixture(async f => {
  const root = await plugin(f.home, '1.0');
  await put(join(f.root, 'private', 'private.txt'), 'PRIVATE_OUTSIDE');
  await symlink(join(f.root, 'private'), join(root, 'docs', 'escape'), 'junction');
  const native = (await f.skills.catalog([])).skills[0]!;
  await assert.rejects(f.skills.read([], native.id, '../../docs/escape/private.txt'), /links must stay inside/);
  await put(join(root, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'computer-use', version: '1.0', skills: '../outside' }));
  const invalid = await f.skills.catalog([]);
  assert.equal(invalid.skills.length, 0); assert.ok(invalid.errors.some(item => item.error.includes('inside their package')));
}));

test('service-restricted native instructions remain metadata-only even when the package manifest says MIT', async () => fixture(async f => {
  const root = await plugin(f.home, '1.0');
  await put(join(root, 'skills', 'computer-use', 'LICENSE.txt'), 'Do not retain copies outside the Services.');
  const skill = (await f.skills.catalog([])).skills[0]!;
  assert.match(skill.readRestriction!, /restricts reuse/);
  await assert.rejects(f.skills.read([], skill.id), /metadata is discoverable/);
}));

test('runtime preparation uses the managed open-source backend and rejects escaped task directories', async () => fixture(async f => {
  const root = await runtime(join(f.root, 'runtime')), workspace = join(f.data, 'workspaces', 'fixture'); await mkdir(workspace, { recursive: true });
  const signal = new AbortController().signal;
  const prepared = await loadWorkspaceDependencies(workspace, signal, { runtimeRoot: root, home: f.home, dataDirectory: f.data });
  assert.equal(prepared.backend, 'python-artifacts'); assert.equal(prepared.receipt.packages['python-docx'], '1.2.0');
  assert.equal(prepared.workspaceDirectory, await realpath(workspace));
  assert.equal(prepared.nodeModules, null); assert.equal(prepared.capabilities.artifactTool, false);
  assert.equal(prepared.capabilities.python, true); assert.equal(prepared.capabilities.docxRendering, false);
  assert.equal(prepared.environment.RUNTIME_NODE, prepared.nodeBinary);
  assert.equal(JSON.parse(await readFile(join(root, 'runtime.json'), 'utf8')).backend, 'python-artifacts');
  await loadWorkspaceDependencies(workspace, signal, { runtimeRoot: root });
  await rm(prepared.buildDirectory, { recursive: true });
  const outside = join(f.root, 'outside'); await mkdir(outside);
  await symlink(outside, prepared.buildDirectory, 'junction');
  await assert.rejects(loadWorkspaceDependencies(workspace, signal, { runtimeRoot: root }), /stay inside/);
}));

test('runtime inventory is honest about missing or foreign installations and managed renderer paths', async () => fixture(async f => {
  assert.equal((await inspectSkillRuntime({ home: f.home, dataDirectory: f.data })).available, false);
  const root = await runtime(join(f.root, 'runtime'));
  await put(join(root, 'runtime.json'), '{invalid');
  const invalid = await inspectSkillRuntime({ runtimeRoot: root });
  assert.equal(invalid.available, false);
  assert.match('reason' in invalid ? invalid.reason : '', /receipt is unreadable/);
  await put(join(root, 'runtime.json'), JSON.stringify({ backend: 'evaluation-only-artifact-tool' }));
  assert.equal((await inspectSkillRuntime({ runtimeRoot: root })).available, false);
  await runtime(root);
  const executable = process.platform === 'win32' ? '.exe' : '';
  const office = join(f.data, 'tools', 'libreoffice', 'program', `soffice${executable}`);
  await put(office, 'fixture LibreOffice');
  await put(join(f.data, 'tools', 'libreoffice', 'runtime.json'), JSON.stringify({ soffice: office, version: 'fixture' }));
  const inspected = await inspectSkillRuntime({ runtimeRoot: root, dataDirectory: f.data });
  assert.equal(inspected.available, true);
  if (!inspected.available) throw Error('Expected test runtime.');
  assert.equal(inspected.libreOffice, office); assert.equal(inspected.capabilities.docxRendering, true);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(loadWorkspaceDependencies(f.data, controller.signal, { runtimeRoot: root }), /aborted/);
}));
