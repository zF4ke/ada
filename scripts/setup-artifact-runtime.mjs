import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { cp, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { artifactPythonPolicy, resolveArtifactPython } from './artifact-python.mjs';

const run = promisify(execFile), { values } = parseArgs({ options: { data: { type: 'string' }, python: { type: 'string' } } });
if (values.data && !isAbsolute(values.data)) throw Error('Use --data with an absolute Ada data directory.');
const data = resolve(values.data ?? process.env.ADA_DATA_DIR ?? join(process.env.LOCALAPPDATA ?? join(homedir(), '.local', 'share'), 'Ada'));
const root = join(data, 'tools', 'artifacts'), environment = join(root, 'venv');
const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const skillAssets = await stat(join(scriptDirectory, 'skills')).then(value => value.isDirectory() ? join(scriptDirectory, 'skills') : null, () => null)
  ?? join(scriptDirectory, '..', 'resources', 'skills');
const python = process.platform === 'win32' ? join(environment, 'Scripts', 'python.exe') : join(environment, 'bin', 'python');
const uv = process.platform === 'win32' ? join(homedir(), '.local', 'bin', 'uv.exe') : 'uv';
const hasUv = await stat(uv).then(value => value.isFile(), () => false);
const packageVersions = JSON.parse(await readFile(join(skillAssets, 'runtime-packages.json'), 'utf8'));
const packages = Object.keys(packageVersions), requirements = packages.map(name => `${name}==${packageVersions[name]}`);
await mkdir(root, { recursive: true });
if (!await stat(python).then(value => value.isFile(), () => false)) {
  const base = await resolveArtifactPython(run, values.python ?? process.env.ADA_ARTIFACT_PYTHON);
  if (!base && !hasUv) throw new Error(`Install Python 3.${artifactPythonPolicy.minimumMinor} or newer, or uv, then retry. You can choose an interpreter with --python or ADA_ARTIFACT_PYTHON.`);
  await run(hasUv ? uv : base, hasUv ? ['venv', '--python', base ?? artifactPythonPolicy.preferredVersion, environment] : ['-m', 'venv', environment], { windowsHide: true });
}
await run(hasUv ? uv : python, hasUv ? ['pip', 'install', '--python', python, ...requirements] : ['-m', 'pip', 'install', ...requirements], { windowsHide: true, maxBuffer: 4_000_000 });
const probe = 'import importlib.metadata as m,json,sys; names=json.loads(sys.argv[1]); print(json.dumps({"pythonVersion":sys.version.split()[0],"packages":{n:m.version(n) for n in names}}))';
const { stdout } = await run(python, ['-c', probe, JSON.stringify(packages)], { windowsHide: true });
const receipt = { version: 1, backend: 'python-artifacts', pythonBinary: python, ...JSON.parse(stdout), installedAt: new Date().toISOString(),
  sources: ['https://pypi.org/', 'https://python-docx.readthedocs.io/', 'https://python-pptx.readthedocs.io/', 'https://xlsxwriter.readthedocs.io/', 'https://pypdfium2.readthedocs.io/'] };
await writeFile(join(root, 'runtime.json'), JSON.stringify(receipt, null, 2));
const skills = ['ada-documents', 'ada-pdf', 'ada-spreadsheets', 'ada-presentations', 'ada-visualize', 'ada-templates'];
for (const name of skills) {
  const destination = join(data, 'skills', name);
  if (!await stat(destination).then(() => true, () => false)) await cp(join(skillAssets, name), destination, { recursive: true, errorOnExist: true });
}
await cp(join(skillAssets, 'render-artifact.py'), join(root, 'render-artifact.py'));
console.log(JSON.stringify({ root, python, packages: receipt.packages, skills }));
