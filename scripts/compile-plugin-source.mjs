import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile, stat } from 'node:fs/promises';
import { dirname, join, resolve, extname } from 'node:path';
import { createHash } from 'node:crypto';
import { regularFiles } from '../packages/plugins/src/files.ts';
import { canonical, pluginId, packagePath } from '../packages/plugins/src/identity.ts';
import { validateManifest } from '../packages/plugins/src/manifest.ts';
import { pathToFileURL } from 'node:url';

const hash = value => createHash('sha256').update(value).digest('hex');
/** Compile package-owned source once. Renderer loading always uses these exact inventoried bytes. */
export async function compileBuiltinPackage(repository, name, target, identity, version) {
  const root = join(repository, 'apps/server/src/plugins/builtin', name), desktop = join(repository, 'apps/desktop/src/plugins', name, 'index.tsx');
  const template = JSON.parse(await readFile(join(root, 'ada-plugin.json'), 'utf8'));
  if (!pluginId(template.id)) throw new Error('Invalid builtin package identity.');
  for(const path of [template.entries?.server,template.entries?.desktop,...template.entries?.desktopStyles??[],...(template.contributes?.guidance??[]).map(item=>item.path),...(template.contributes?.views??[]).flatMap(view=>view.brand?.icon?[view.brand.icon]:[])].filter(Boolean))packagePath(path);
  await mkdir(target, { recursive: true });
  if (template.entries?.server) await build({ entryPoints: [join(root, 'module.ts')], outfile: join(target, template.entries.server), bundle: true, platform: 'node', target: 'node24', format: 'esm',
    define: { __ADA_BUILD__: JSON.stringify(identity) }, loader: { '.md': 'text' }, logLevel: 'warning', external: ['@napi-rs/canvas'] });
  if (template.entries?.desktop) await build({ entryPoints: [desktop], outfile: join(target, template.entries.desktop), bundle: true, platform: 'browser', target: 'chrome148', format: 'esm',
    loader: { '.svg': 'dataurl', '.md': 'text' }, external: ['react', 'react-dom'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning' });
  await cp(root, join(target, 'source'), { recursive: true });
  for (const path of new Set((template.contributes?.views ?? []).flatMap(view => view.brand?.icon ? [view.brand.icon] : []))) {
    await mkdir(dirname(join(target, path)), { recursive: true }); await cp(join(root, path), join(target, path));
  }
  if (template.entries?.desktop) await cp(dirname(desktop), join(target, 'source/desktop'), { recursive: true });
  for (const entry of template.contributes?.guidance ?? []) {
    const prompt = join(repository, 'resources/prompts/integrations', name === 'google-calendar' ? 'google.md' : name + '.md');
    const bytes = await readFile(prompt);
    await mkdir(dirname(join(target, entry.path)), { recursive: true }); await writeFile(join(target, entry.path), bytes);
  }
  const entries = { ...template.entries };
  if (entries.desktop) {
    const emitted = entries.desktop.slice(0, -extname(entries.desktop).length) + '.css';
    const exists = await stat(join(target, emitted)).then(item => item.isFile(), error => { if (error.code === 'ENOENT') return false; throw error; });
    entries.desktopStyles = [...new Set([...(entries.desktopStyles ?? []), ...(exists ? [emitted] : [])])];
    for (const path of entries.desktopStyles) if (!await stat(join(target, path)).then(item => item.isFile(), () => false)) { await mkdir(dirname(join(target, path)), { recursive: true }); await cp(join(root, path), join(target, path)); }
    let total = 0; for (const path of entries.desktopStyles) total += (await stat(join(target, path))).size;
    if (total > 4 * 1024 * 1024) throw new Error('Compiled plugin styles exceed 4 MiB.');
  }
  const files = [];
  for (const path of (await regularFiles(target, 10_000)).filter(path => path !== 'ada-plugin.json')) { const bytes = await readFile(join(target, path)); files.push({ path, sha256: hash(bytes), bytes: bytes.length }); }
  files.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const manifest = validateManifest({ ...template, ...(version ? { version } : {}), entries, files });
  await writeFile(join(target, 'ada-plugin.json'), canonical(manifest));
  return { manifest, reference: { id: manifest.id, version: manifest.version, digest: hash(canonical(manifest)) }, root: target };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [repository, name, target, identity, version] = process.argv.slice(2);
  if (!repository || !name || !target || !identity) throw new Error('Supply repository, builtin name, target and exact source identity.');
  const result = await compileBuiltinPackage(repository, name, target, JSON.parse(identity), version);
  process.stdout.write(JSON.stringify(result.reference));
}
