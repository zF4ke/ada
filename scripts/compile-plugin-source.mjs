import { compilePlugin } from '../packages/plugins/build.mjs';
const [source, target] = process.argv.slice(2);
if (!source || !target) throw new Error('Supply the package-owned source folder and a fresh output folder.');
const manifest = await compilePlugin(source, target);
console.log(JSON.stringify({ id: manifest.id, version: manifest.version }));
