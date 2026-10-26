import { mkdir, readFile, readdir, writeFile, cp, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { canonical,pluginId } from '../packages/plugins/src/identity.ts';
import { validateManifest } from '../packages/plugins/src/manifest.ts';

async function styleTexts(root,manifest){let bytes=0;const texts=[];for(const path of manifest.entries?.desktopStyles??[]){const text=await readFile(join(root,path),'utf8');bytes+=Buffer.byteLength(text);if(bytes>4*1024*1024)throw new Error('Compiled plugin styles exceed4MiB.');texts.push(text);}return texts;}
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function inventory(root, prefix = '') {
  const files = [];
  for (const entry of (await readdir(join(root, prefix), { withFileTypes: true })).sort((a, b) => a.name < b.name ? -1 : 1)) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error('Plugin build inputs cannot be links.');
    if (entry.isDirectory()) files.push(...await inventory(root, path));
    else if (entry.isFile() && path !== 'ada-plugin.json') { const bytes = await readFile(join(root, path)); files.push({ path, bytes: bytes.length, sha256: hash(bytes) }); }
  }
  return files;
}
/** Build ordinary immutable packages before the renderer imports their exact references. */
export async function buildPluginPackages(identity) {
  const destination = resolve('dist/server/plugins'); await rm(destination,{recursive:true,force:true});await mkdir(destination, { recursive: true });
  const packages = [], modules = [], packageRefs = [],compiledInputRefs=[];
  let locked = null;
  try { locked = JSON.parse(await readFile('resources/plugin-inputs.json', 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (locked) {
    if (locked.format !== 1 || !Array.isArray(locked.packages)) throw new Error('Invalid locked plugin source inputs.');
    const ids=new Set();
    for (const item of locked.packages) {
      if (!/^resources\/plugin-inputs\/[a-f0-9]{64}$/.test(item.path)) throw new Error('Invalid locked plugin source path.');
      const manifest = validateManifest(JSON.parse(await readFile(join(item.path, 'ada-plugin.json'), 'utf8')));
      if(ids.has(manifest.id)||item.reference.id!==manifest.id||item.reference.version!==manifest.version||!item.path.endsWith('/'+item.reference.digest))throw new Error('Locked plugin identities are inconsistent or duplicated.');ids.add(manifest.id);
      const actual = (await inventory(item.path)).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
      if (hash(canonical(manifest)) !== item.reference.digest || canonical(actual) !== canonical([...manifest.files].sort((a, b) => a.path < b.path ? -1 : 1))) throw new Error('Locked plugin source bytes changed.');
      const path = `plugins/${manifest.id}`; await rm(join('dist/server', path), { recursive: true, force: true }); await cp(item.path, join('dist/server', path), { recursive: true });
      if(item.role!==undefined&&!['selected','compiled-only'].includes(item.role))throw new Error('Invalid locked plugin input role.');
      if(item.role==='compiled-only'){if(!manifest.entries?.desktop)throw new Error('A compiled-only input has no desktop module.');compiledInputRefs.push(item.reference);}
      packages.push({ path, digest: item.reference.digest,...(item.role==='compiled-only'?{role:'compiled-only'}:{}) }); packageRefs.push(item.reference);
      if (manifest.entries?.desktop) modules.push({ reference: item.reference, path: resolve(item.path, manifest.entries.desktop), styles: await styleTexts(item.path,manifest) });
    }
  } else {
    const source = 'resources/bundled-plugins';
    const names = await readdir(source).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    for (const name of names.sort()) {
      const root = join(source, name); if (!(await stat(root)).isDirectory()) continue;
      const template = JSON.parse(await readFile(join(root, 'ada-plugin.json'), 'utf8'));
      if(!pluginId(template.id))throw new Error('Invalid builtin package identity.');
      const path = `plugins/${template.id}`, target = join('dist/server', path);
      await rm(target, { recursive: true, force: true }); await mkdir(target, { recursive: true });
      const manifest = validateManifest(template), reference = { id: manifest.id, version: manifest.version, digest: hash(canonical(manifest)) };
      const actual = (await inventory(root)).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
      if (canonical(actual) !== canonical([...manifest.files].sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0))) throw new Error('Bundled plugin bytes changed. Rebuild the owning package before bundling it.');
      await cp(root, target, { recursive: true });
      const digest=reference.digest;packages.push({path,digest});packageRefs.push(reference);
      if (manifest.entries?.desktop) modules.push({ reference, path: resolve(target, manifest.entries.desktop),styles:await styleTexts(target,manifest) });
    }
  }
  if(modules.reduce((total,item)=>total+item.styles.reduce((bytes,text)=>bytes+Buffer.byteLength(text),0),0)>4*1024*1024)throw new Error('Compiled plugin styles exceed the cumulative 4 MiB limit.');
  await writeFile('dist/server/builtin-inventory.json', JSON.stringify({ format: 1, releaseDigest: identity.sourceHash, packages }));
  const availableCompiledRefs = modules.map(item => item.reference);
  const plugin = { name: 'ada-compiled-plugin-contributions', setup(context) {
    context.onResolve({ filter: /^ada:compiled-plugin-contributions$/ }, () => ({ path: 'contributions', namespace: 'ada-plugins' }));
    context.onLoad({ filter: /.*/, namespace: 'ada-plugins' }, () => ({ loader: 'js', resolveDir: process.cwd(), contents:
      `export const availableCompiledRefs=${JSON.stringify(availableCompiledRefs)};export const compiledPlugins=[${modules.map(item => `{reference:${JSON.stringify(item.reference)},load:()=>import(${JSON.stringify(item.path)}),styles:${JSON.stringify(item.styles)}}`).join(',')}];` }));
  } };
  return { plugin, availableCompiledRefs, packageRefs,compiledInputRefs };
}
