import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { lstat, mkdir, readFile, realpath, stat } from 'node:fs/promises';

type RuntimeHost = { home?: string; runtimeRoot?: string; dataDirectory?: string };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const file = (path: string) => stat(path).then(value => value.isFile(), () => false);
const directory = (path: string) => stat(path).then(value => value.isDirectory(), () => false);
const contains = (root: string, path: string) => { const part = relative(root, path); return !isAbsolute(part) && part.split(/[\\/]/)[0] !== '..'; };
const dataDirectory = (host: RuntimeHost) => host.dataDirectory ?? process.env.ADA_DATA_DIR ?? join(process.env.LOCALAPPDATA ??
  (process.platform === 'win32' ? join(host.home ?? homedir(), 'AppData', 'Local') : join(host.home ?? homedir(), '.local', 'share')), 'Ada');
async function bootstrapScript() {
  const candidates = [...(typeof __dirname === 'string' ? [join(__dirname, 'artifacts', 'setup-artifact-runtime.mjs')] : []), join(process.cwd(), 'scripts', 'setup-artifact-runtime.mjs')];
  return (await Promise.all(candidates.map(async path => await file(path) ? path : null))).find(Boolean) ?? null;
}

async function documentRenderer(data: string) {
  const root = join(data, 'tools', 'libreoffice');
  try {
    const receipt = JSON.parse(await readFile(join(root, 'runtime.json'), 'utf8')) as { soffice?: string; version?: string };
    if (receipt.soffice && contains(await realpath(root), await realpath(receipt.soffice)) && await file(receipt.soffice)) return receipt.soffice;
  } catch { /* A missing managed renderer does not hide installed Python authoring tools. */ }
  const executable = process.platform === 'win32' ? 'soffice.exe' : 'soffice';
  const candidates = [process.platform === 'win32' ? join(process.env.ProgramFiles ?? 'C:\\Program Files', 'LibreOffice', 'program', executable) : '/usr/bin/libreoffice',
    ...(process.env.PATH ?? '').split(delimiter).filter(Boolean).map(path => join(path, executable))];
  return (await Promise.all(candidates.map(async path => await file(path) ? path : null))).find(Boolean) ?? null;
}

/** Inventory only. Uses Ada's open-source packages, never Codex's evaluation-only artifact-tool. */
export async function inspectSkillRuntime(host: RuntimeHost = {}) {
  const data = dataDirectory(host), root = host.runtimeRoot ?? join(data, 'tools', 'artifacts');
  let manifestText: string;
  try { manifestText = await readFile(join(root, 'runtime.json'), 'utf8'); }
  catch { return { available: false as const, bootstrapScript: await bootstrapScript(), reason: 'Ada artifact dependencies are not installed. Run the returned bootstrapScript with Node on the Ada server PC, then call load_workspace_dependencies again.' }; }
  let manifest: { version?: number; backend?: string; pythonBinary?: string; pythonVersion?: string; packages?: Record<string, string> };
  try { manifest = JSON.parse(manifestText); }
  catch { return { available: false as const, reason: 'The artifact runtime receipt is unreadable. Re-run Ada artifact setup.' }; }
  if (manifest.version !== 1 || manifest.backend !== 'python-artifacts' || !manifest.pythonBinary || !manifest.packages) return { available: false as const, reason: 'The artifact runtime receipt is incompatible. Re-run Ada artifact setup.' };
  const pythonBinary = join(root, 'venv', ...(process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python']));
  const normalize = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
  const environmentRoot = await realpath(join(root, 'venv')).catch(() => null);
  if (!environmentRoot || !contains(await realpath(root), environmentRoot) || normalize(manifest.pythonBinary) !== normalize(pythonBinary) || !await file(pythonBinary))
    return { available: false as const, reason: 'The managed artifact Python environment is unavailable.' };
  const packages = join(root, 'venv', process.platform === 'win32' ? 'Lib' : 'lib', ...(process.platform === 'win32' ? [] : [`python${manifest.pythonVersion?.split('.').slice(0, 2).join('.')}`]), 'site-packages');
  const module = async (name: string) => await directory(join(packages, name));
  const capabilities = { artifactTool: false, python: true, pdf: await module('reportlab') && await module('pypdf'),
    docx: await module('docx'), xlsx: await module('xlsxwriter') && await module('openpyxl'), pptx: await module('pptx'), pdfRendering: await module('pypdfium2') };
  const libreOffice = await documentRenderer(data), renderScript = join(root, 'render-artifact.py');
  const rendererAvailable = await file(renderScript), binDirectories = libreOffice ? [dirname(libreOffice)] : [];
  return { available: true as const, backend: 'python-artifacts' as const, root, bootstrapScript: await bootstrapScript(), nodeBinary: process.execPath, nodeModules: null,
    pythonBinary, binDirectories, libreOffice, renderScript: rendererAvailable ? renderScript : null,
    capabilities: { ...capabilities, officeRendering: Boolean(libreOffice) && capabilities.pdfRendering && rendererAvailable,
      docxRendering: Boolean(libreOffice) && capabilities.docx && capabilities.pdfRendering && rendererAvailable },
    receipt: { runtimeManifestHash: hash(manifestText), pythonVersion: manifest.pythonVersion ?? 'unknown', packages: manifest.packages } };
}

/** Prepare one task's build directory. Runtime package files stay in the managed installation. */
export async function loadWorkspaceDependencies(workspace: string, signal: AbortSignal, host: RuntimeHost = {}) {
  signal.throwIfAborted();
  if (!isAbsolute(workspace) || (await lstat(workspace)).isSymbolicLink()) throw new Error('Use the absolute Ada task workspace, without a link.');
  const runtime = await inspectSkillRuntime(host);
  if (!runtime.available) {
    const setup = await bootstrapScript();
    throw new Error(`${runtime.reason}${setup ? ` Setup entrypoint: ${setup}. Run it with Node and --data ${dataDirectory(host)}.` : ''}`);
  }
  const root = await realpath(workspace), logicalBuild = join(root, '.ada-artifacts');
  signal.throwIfAborted();
  await mkdir(logicalBuild, { recursive: true });
  const buildDirectory = await realpath(logicalBuild);
  if (!contains(root, buildDirectory)) throw new Error('The artifact build directory must stay inside the task workspace.');
  signal.throwIfAborted();
  return { ...runtime, workspaceDirectory: root, buildDirectory,
    environment: { RUNTIME_NODE: runtime.nodeBinary, RUNTIME_NODE_MODULES: null, RUNTIME_PYTHON: runtime.pythonBinary,
      RUNTIME_BIN_DIR: runtime.binDirectories[0] ?? null, RUNTIME_BIN_DIRS: runtime.binDirectories },
    instructions: 'Use pythonBinary for Python builders under buildDirectory. Available packages are recorded in receipt.packages. Prepend binDirectories to child process PATH. Use renderScript with --output-dir and --soffice to render office files. Follow ada-documents, ada-pdf, ada-spreadsheets or ada-presentations. This is an open-source backend, not the Codex artifact-tool JavaScript API. Outputs stay in the task workspace.' };
}
