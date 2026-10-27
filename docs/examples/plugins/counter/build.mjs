import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { canonical, digest } from '../../../../packages/plugins/src/identity.ts';
import { validateManifest } from '../../../../packages/plugins/src/manifest.ts';
import { encodeArchive } from '../../../../packages/plugins/src/archive.ts';

const source = dirname(fileURLToPath(import.meta.url)), output = process.argv[2] ? resolve(process.argv[2]) : resolve(source, '../../../../artifacts/plugin-examples/counter');
await mkdir(output, { recursive: true });
const files = new Map();
for (const path of ['server.mjs', 'view.html']) { const bytes = await readFile(join(source, path)); files.set(path, bytes); await copyFile(join(source, path), join(output, path)); }
const template = JSON.parse(await readFile(join(source, 'ada-plugin.template.json'), 'utf8'));
const manifest = validateManifest({ ...template, files: [...files].map(([path, bytes]) => ({ path, bytes: bytes.length, sha256: digest(bytes) })) });
await writeFile(join(output, 'ada-plugin.json'), canonical(manifest));
await writeFile(join(output, '../counter.ada-plugin'), encodeArchive(manifest, files));
process.stdout.write(JSON.stringify({ path: output, reference: { id: manifest.id, version: manifest.version, digest: digest(canonical(manifest)) } }) + '\n');
