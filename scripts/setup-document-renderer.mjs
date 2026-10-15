import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, writeFile, readdir, stat, unlink } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// Explicit setup only. Runtime discovery never downloads or starts software.
if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('This renderer package requires Windows x64.');
const metadata = JSON.parse(await readFile(new URL('./document-renderer.json', import.meta.url), 'utf8')
  .catch(error => { if (error.code !== 'ENOENT') throw error; return readFile(new URL('../resources/document-renderer.json', import.meta.url), 'utf8'); }));
const configured = process.env.ADA_DATA_DIR ?? (process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Ada') : undefined);
if (!configured) throw new Error('Choose an Ada data directory with ADA_DATA_DIR.');
const managed = resolve(configured, 'tools', 'libreoffice'), target = join(managed, metadata.version);
const installer = join(managed, `LibreOffice-${metadata.version}.msi`);
const log = join(managed, 'setup.log');
const inside = path => { const part = relative(managed, resolve(path)); if (!part || part === '..' || part.startsWith(`..${sep}`)) throw new Error('Unexpected managed renderer path.'); };
inside(target); inside(installer);
await mkdir(managed, { recursive: true }); await mkdir(dirname(log), { recursive: true });
async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
async function executable(path, args) {
  return new Promise((accept, reject) => {
    const child = spawn(path, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    child.stdout.on('data', bytes => { output += bytes; }); child.stderr.on('data', bytes => { output += bytes; });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? accept(output.trim()) : reject(new Error(`Renderer setup command exited ${code}. Check ${log}.`)));
  });
}
async function findProgram(root, depth = 0) {
  const direct = join(root, 'program', 'soffice.com');
  if (await stat(direct).then(value => value.isFile(), () => false)) return direct;
  if (depth >= 3) return undefined;
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const found = await findProgram(join(root, entry.name), depth + 1);
    if (found) return found;
  }
}
let program = await stat(target).then(() => findProgram(target), () => undefined);
if (!program) {
  console.log(`Downloading verified LibreOffice ${metadata.version} for Ada's document rendering.`);
  const response = await fetch(metadata.url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok || !response.body) throw new Error(`Document renderer download returned HTTP ${response.status}.`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(installer));
  if (await digest(installer) !== metadata.sha256) throw new Error('Document renderer checksum does not match the pinned official package.');
  console.log('Extracting the renderer into Ada tools. This does not register a system installation.');
  await executable(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'msiexec.exe'), ['/a', installer, '/qn', `TARGETDIR=${target}`, '/l*v', log]);
  program = await findProgram(target);
}
if (!program) throw new Error('The extracted renderer did not contain soffice.com.');
inside(program);
const observedVersion = await executable(program, ['--version']);
if (!observedVersion.includes(metadata.version)) throw new Error('The renderer reports a different version.');
await writeFile(join(managed, 'runtime.json'), JSON.stringify({ ...metadata, soffice: program, observedVersion }, null, 2) + '\n');
await unlink(installer).catch(error => { if (error.code !== 'ENOENT') throw error; });
console.log(JSON.stringify({ ready: true, version: metadata.version, program }));
