import { build } from 'esbuild';
import { cp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { regularFiles } from './src/files.ts';
import { canonical, digest, packagePath } from './src/identity.ts';
import { validateManifest } from './src/manifest.ts';

const sdk = resolve(dirname(fileURLToPath(import.meta.url)), '../plugin-sdk/src');
const dependencies = resolve(sdk, '../../../node_modules');

/** Compile a package-owned source tree through the shared plugin SDK. */
export async function compilePlugin(source, destination) {
  source = resolve(source); destination = resolve(destination);
  const config = JSON.parse(await readFile(join(source, 'build.json'), 'utf8'));
  if (config.format !== 1 || Object.keys(config).some(key => !['format', 'server', 'desktop'].includes(key))) throw new Error('Invalid plugin build declaration.');
  const template = JSON.parse(await readFile(join(source, 'ada-plugin.template.json'), 'utf8'));
  await regularFiles(source, 4096);
  await mkdir(destination, { recursive: true });
  if ((await readdir(destination)).length) throw new Error('Compile into a fresh output folder.');
  await cp(source, join(destination, 'source'), { recursive: true });
  const alias = Object.fromEntries(['server', 'security', 'ui'].map(name => [`@ada/plugin-sdk/${name}`, join(sdk, name + (name === 'ui' ? '.tsx' : '.ts'))]));
  for (const [host, entry] of Object.entries({ server: config.server, desktop: config.desktop })) {
    if (!entry) continue;
    packagePath(entry);
    const output = template.entries?.[host]; packagePath(output);
    await build({ entryPoints: [join(source, entry)], outfile: join(destination, output), bundle: true, minify: true, platform: host === 'server' ? 'node' : 'browser', target: host === 'server' ? 'node24' : 'chrome148', format: 'esm', jsx: 'automatic', alias, nodePaths: [dependencies],
      loader: { '.svg': 'dataurl', '.md': 'text' }, external: host === 'desktop' ? ['react', 'react-dom'] : ['@napi-rs/canvas'], define: { 'process.env.NODE_ENV': '"production"' }, logLevel: 'warning' });
  }
  const files = [];
  for (const path of await regularFiles(destination, 4096)) {
    if (path === 'ada-plugin.json') continue;
    const bytes = await readFile(join(destination, path)); files.push({ path, bytes: bytes.length, sha256: digest(bytes) });
  }
  const manifest = validateManifest({ ...template, files });
  await writeFile(join(destination, 'ada-plugin.json'), canonical(manifest));
  return manifest;
}
