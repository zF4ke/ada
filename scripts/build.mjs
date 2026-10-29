import { currentStorageSchema } from '../packages/protocol/src/storage-schema.ts';
import { build as esbuild } from 'esbuild';
import { mkdir, copyFile, readdir, readFile, writeFile, rm, cp } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { buildPluginPackages } from './build-plugins.mjs';
import { canonical } from '../packages/plugins/src/identity.ts';
import { buildNative } from './build-native.mjs';

// Native canvas is shipped as a dependency, including when reached through MCP image tools.
const build = options => esbuild({ ...options, external: [...new Set(['@napi-rs/canvas', ...(options.external ?? [])])] });

const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0')
  .filter(path => /^(apps\/|packages\/|resources\/|scripts\/|package(?:-lock)?\.json$|tsconfig\.json$)/.test(path));
const source = createHash('sha256'), assembledSource = createHash('sha256');
for (const path of [...new Set(tracked)].sort()) {
  source.update(path).update('\0');
  try { const bytes = createHash('sha256').update(await readFile(path)).digest(); source.update(bytes); if(path!=='resources/plugin-composition.json')assembledSource.update(path).update('\0').update(bytes); }
  catch (error) { if (error.code !== 'ENOENT') throw error; source.update('deleted'); if(path!=='resources/plugin-composition.json')assembledSource.update(path).update('\0').update('deleted'); }
}
const identity = { version: JSON.parse(await readFile('package.json', 'utf8')).version,
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), sourceHash: source.digest('hex'), node: process.version };
const compiledPlugins = await buildPluginPackages(identity);
let composition;
try { composition = JSON.parse(await readFile('resources/plugin-composition.json','utf8')); } catch(error) { if(error.code!=='ENOENT')throw error; }
if(composition){const {digest,...body}=composition;if(createHash('sha256').update(canonical(body)).digest('hex')!==digest || composition.generatedSourceDigest!==assembledSource.digest('hex') || composition.dependencyLockDigest!==createHash('sha256').update(await readFile('package-lock.json')).digest('hex') || canonical(composition.packages)!==canonical(compiledPlugins.packageRefs)||canonical(composition.compiledInputs??[])!==canonical(compiledPlugins.compiledInputRefs))throw new Error('Plugin composition source, dependency lock, roles or immutable package inputs changed. Reassemble before building.');}
else{const body={format:1,upstream:{commit:identity.commit,sourceHash:identity.sourceHash},packages:compiledPlugins.packageRefs,order:compiledPlugins.packageRefs.map(item=>item.id),patches:[],dependencyLockDigest:createHash('sha256').update(await readFile('package-lock.json')).digest('hex'),generatedSourceDigest:identity.sourceHash,pluginApi:1,clientContract:'ada-client-v1',serverContract:'ada-server-v1'};composition={...body,digest:createHash('sha256').update(canonical(body)).digest('hex')};}
let pluginSelection;try{pluginSelection=JSON.parse(await readFile('resources/plugin-selection.json','utf8'));}catch(error){if(error.code!=='ENOENT')throw error;}
if(pluginSelection&&(pluginSelection.format!==1||!Number.isSafeInteger(pluginSelection.expectedGeneration)||!Array.isArray(pluginSelection.desired)))throw new Error('Invalid generation seal.');
const pluginMetadata={composition,availableCompiledRefs:compiledPlugins.availableCompiledRefs,...(pluginSelection?{pluginSelection}: {})};
const common = { bundle: true, platform: 'node', target: 'node24', format: 'cjs', sourcemap: true, logLevel: 'warning', loader: { '.md': 'text' }, define: { __ADA_BUILD__: JSON.stringify(identity) } };
await mkdir('dist/server', { recursive: true });
await build({ bundle: true, platform: 'node', target: 'node24', format: 'esm', logLevel: 'warning',
  entryPoints: ['apps/server/src/models/opencode-response-plugin.ts'], outfile: 'dist/server/opencode-response.mjs' });
try { await copyFile('resources/schema-change.json', 'dist/server/schema-change.json'); }
catch (error) { if (error.code !== 'ENOENT') throw error; await rm('dist/server/schema-change.json', { force: true }); }
await build({ ...common, format: 'esm', entryPoints: ['apps/server/src/document-worker.ts'], outfile: 'dist/server/document-worker.mjs', external: ['pdfjs-dist/*', '@napi-rs/canvas'] });
await writeFile('dist/server/runtime.json', JSON.stringify({ protocol: 1, schema: currentStorageSchema, storageProtection: 1, build: identity, ...pluginMetadata }));
await buildNative();
await mkdir('dist/tests', { recursive: true });
await build({ ...common, entryPoints: ['tests/self-change-runtime-fixture.ts'], outfile:'dist/tests/self-change-runtime-fixture.cjs',external:['better-sqlite3','sqlite-vec','playwright-core'] });
await build({ ...common, entryPoints: ['scripts/test-background-workspace.ts'], outfile: 'dist/tests/test-background-workspace.cjs' });
await build({ ...common, entryPoints: ['scripts/test-setup-merge-development.ts'], outfile: 'dist/tests/test-setup-merge-development.cjs' });
await build({ ...common, entryPoints: ['scripts/test-background-browser.ts'], outfile: 'dist/tests/test-background-browser.cjs' });
await build({ ...common, entryPoints: ['scripts/test-background-dialogs.ts'], outfile: 'dist/tests/test-background-dialogs.cjs' });
await build({ ...common, entryPoints: ['scripts/test-background-existing.ts'], outfile: 'dist/tests/test-background-existing.cjs' });
await build({ ...common, entryPoints: ['scripts/test-background-apps.ts'], outfile: 'dist/tests/test-background-apps.cjs' });
await build({ ...common, entryPoints: ['scripts/qualify-native-discord.mjs'], outfile: 'dist/tests/qualify-native-discord.cjs' });
await mkdir('dist/desktop/renderer', { recursive: true });
await writeFile('dist/desktop/desktop.json', JSON.stringify({ protocol: 1, storageProtection: 1, electron: JSON.parse(await readFile('node_modules/electron/package.json', 'utf8')).version, build: identity,...pluginMetadata }));
await build({ ...common, entryPoints: ['apps/server/src/main.ts', 'apps/server/src/worker.ts'], outdir: 'dist/server', outExtension: { '.js': '.cjs' }, external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['apps/server/src/plugins/worker.ts'], outfile:'dist/server/plugin-worker.cjs',external:['better-sqlite3','sqlite-vec','playwright-core'] });
await build({ ...common, entryPoints: ['apps/server/src/plugins/git-worker.ts'], outfile:'dist/server/plugin-git-worker.cjs' });
await build({ ...common, entryPoints: ['apps/server/src/home-worker.ts'], outfile: 'dist/server/home-worker.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['apps/server/src/setup-merge-worker.ts'], outfile: 'dist/server/setup-merge-worker.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['apps/server/src/data-protection-worker.ts'], outfile: 'dist/server/data-protection-worker.cjs', external: ['better-sqlite3'] });
await build({ ...common, entryPoints: ['apps/server/src/runtime-entry.ts'], outdir: 'dist/server', outExtension: { '.js': '.cjs' }, external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['apps/server/src/engine-probe.ts'], outfile: 'dist/server/engine-probe.cjs', external: ['./runtime-entry.cjs', 'better-sqlite3'] });
await build({ ...common, entryPoints: ['apps/server/src/engine-worker.ts'], outfile: 'dist/server/engine-worker.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['apps/desktop/src/setup/install-recovery-worker.ts'], outfile: 'dist/server/install-recovery-worker.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['apps/server/src/plugin-upgrade-worker.ts'], outfile: 'dist/server/plugin-upgrade-worker.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['apps/server/src/self-change/plugin-build-worker.ts'], outfile: 'dist/server/plugin-build-worker.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['apps/server/src/schema-worker.ts'], outfile: 'dist/server/schema-worker.cjs', external: ['better-sqlite3', 'sqlite-vec'] });
await build({ ...common, entryPoints: ['apps/server/src/engine-desktop-worker.ts'], outfile: 'dist/server/engine-desktop-worker.cjs' });
await build({ ...common, entryPoints: ['apps/server/src/text-worker.ts'], outfile: 'dist/server/text-worker.cjs' });
await build({ ...common, entryPoints: ['apps/server/src/browser-host.ts'], outfile: 'dist/server/browser-host.cjs', external: ['playwright-core'] });
await build({ ...common, entryPoints: ['apps/server/src/work/javascript/worker.ts'], outfile: 'dist/server/javascript-worker.cjs' });
await build({ ...common, entryPoints: ['apps/desktop/src/main.ts'], outfile: 'dist/desktop/desktop-entry.cjs', external: ['electron'] });
await build({ ...common, entryPoints: ['apps/desktop/src/manager-entry.ts'], outfile: 'dist/desktop/manager-entry.cjs', external: ['electron'] });
await build({ ...common, entryPoints: ['apps/desktop/src/bootstrap.ts'], outfile: 'dist/desktop/main.cjs', external: ['electron'] });
await build({ ...common, entryPoints: ['apps/desktop/src/preload.ts', 'apps/desktop/src/navigation-preload.ts', 'apps/desktop/src/pinned-preload.ts', 'apps/desktop/src/artifact-preload.ts', 'apps/desktop/src/reminder-popup-preload.ts'], outdir: 'dist/desktop', outExtension: { '.js': '.cjs' }, external: ['electron'] });
await build({ ...common, entryPoints: ['apps/desktop/src/setup/preload.ts'], outfile: 'dist/desktop/setup-preload.cjs', external: ['electron'] });
await mkdir('dist/desktop/setup', { recursive: true });
await build({ bundle: true, platform: 'browser', target: 'chrome148', entryPoints: ['apps/desktop/src/setup/renderer.ts'], outfile: 'dist/desktop/setup/renderer.js', minify: true });
await copyFile('apps/desktop/src/setup/index.html', 'dist/desktop/setup/index.html');
await build({ bundle: true, target: 'chrome148', entryPoints: ['apps/desktop/src/setup/style.css'], outfile: 'dist/desktop/setup/style.css', minify: true });
await copyFile('apps/desktop/assets/ada.svg', 'dist/desktop/setup/ada.svg');
await build({ bundle: true, platform: 'browser', target: 'chrome148', entryPoints: ['apps/desktop/src/renderer/main.tsx'], plugins:[compiledPlugins.plugin], outfile: 'dist/desktop/renderer/renderer.js', loader: { '.svg': 'dataurl' }, define: { 'process.env.NODE_ENV': '"production"' }, minify: true, sourcemap: true });
await copyFile('apps/server/src/migration.sql', 'dist/server/migration.sql');
await copyFile('apps/server/src/migration-2.sql', 'dist/server/migration-2.sql');
await copyFile('apps/server/src/migration-3.sql', 'dist/server/migration-3.sql');
await copyFile('apps/server/src/migration-4.sql', 'dist/server/migration-4.sql');
await copyFile('apps/server/src/migration-5.sql', 'dist/server/migration-5.sql');
await copyFile('apps/server/src/migration-6.sql', 'dist/server/migration-6.sql');
await copyFile('apps/server/src/migration-7.sql', 'dist/server/migration-7.sql');
await copyFile('apps/server/src/migration-8.sql', 'dist/server/migration-8.sql');
await copyFile('apps/server/src/migration-9.sql', 'dist/server/migration-9.sql');
await copyFile('apps/server/src/migration-10.sql', 'dist/server/migration-10.sql');
await copyFile('apps/server/src/migration-11.sql', 'dist/server/migration-11.sql');
await copyFile('apps/server/src/migration-12.sql', 'dist/server/migration-12.sql');
await copyFile('apps/server/src/migration-13.sql', 'dist/server/migration-13.sql');
await copyFile('apps/server/src/migration-14.sql', 'dist/server/migration-14.sql');
await copyFile('apps/server/src/migration-15.sql', 'dist/server/migration-15.sql');
await copyFile('apps/server/src/migration-16.sql', 'dist/server/migration-16.sql');
await copyFile('apps/server/src/migration-17.sql', 'dist/server/migration-17.sql');
await copyFile('apps/server/src/migration-18.sql', 'dist/server/migration-18.sql');
await copyFile('apps/server/src/migration-19.sql', 'dist/server/migration-19.sql');
await copyFile('apps/server/src/migration-20.sql', 'dist/server/migration-20.sql');
await copyFile('apps/server/src/migration-21.sql', 'dist/server/migration-21.sql');
await copyFile('apps/server/src/migration-22.sql', 'dist/server/migration-22.sql');
await copyFile('apps/server/src/migration-23.sql', 'dist/server/migration-23.sql');
await copyFile('apps/server/src/migration-24.sql', 'dist/server/migration-24.sql');
await copyFile('apps/desktop/src/renderer/index.html', 'dist/desktop/renderer/index.html');
await copyFile('apps/desktop/src/renderer/data-security-progress.html', 'dist/desktop/renderer/data-security-progress.html');
await copyFile('apps/desktop/src/renderer/startup-progress.html', 'dist/desktop/renderer/startup-progress.html');
await mkdir('dist/desktop/assets', { recursive: true });
for (const name of ['ada.png', 'ada.ico', 'ada.svg', 'tray.png']) await copyFile(`apps/desktop/assets/${name}`, `dist/desktop/assets/${name}`);
const tests = await readdir('tests').catch(() => []);
if (tests.length) {
  await mkdir('dist/tests', { recursive: true });
  for (const name of await readdir('dist/tests')) {
    if (/\.test\.cjs(?:\.map)?$/.test(name) && !tests.includes(name.replace(/\.test\.cjs(?:\.map)?$/, '.test.ts'))) await rm(`dist/tests/${name}`);
  }
  await copyFile('dist/server/opencode-response.mjs', 'dist/tests/opencode-response.mjs');
  await build({ ...common, entryPoints: tests.filter(name => name.endsWith('.test.ts')).map(name => `tests/${name}`), outdir: 'dist/tests', outExtension: { '.js': '.cjs' }, external: ['better-sqlite3', 'sqlite-vec', 'playwright-core', 'esbuild'] });
  await copyFile('dist/server/worker.cjs', 'dist/tests/worker.cjs');
  await copyFile('dist/server/text-worker.cjs', 'dist/tests/text-worker.cjs');
  await copyFile('dist/server/document-worker.mjs', 'dist/tests/document-worker.mjs');
  await copyFile('dist/server/browser-host.cjs', 'dist/tests/browser-host.cjs');
  await copyFile('dist/server/AdaJob.exe', 'dist/tests/AdaJob.exe');
  await copyFile('dist/server/AdaJob.exe.config', 'dist/tests/AdaJob.exe.config');
  await copyFile('dist/server/AdaScreen.exe', 'dist/tests/AdaScreen.exe');
  await copyFile('dist/server/AdaScreen.exe.config', 'dist/tests/AdaScreen.exe.config');
  await copyFile('dist/server/AdaBackground.exe', 'dist/tests/AdaBackground.exe');
  await copyFile('dist/server/AdaBackground.exe.config', 'dist/tests/AdaBackground.exe.config');
  await copyFile('dist/server/AdaDataDirectory.exe', 'dist/tests/AdaDataDirectory.exe');
  await copyFile('dist/server/AdaDataDirectory.exe.config', 'dist/tests/AdaDataDirectory.exe.config');
  await build({ ...common, entryPoints: ['tests/fixtures/browser-owner-crash.ts'], outfile: 'dist/tests/browser-owner-crash.cjs', external: ['playwright-core'] });
  await build({ ...common, entryPoints: ['tests/fixtures/stdio-owner-crash.ts'], outfile: 'dist/tests/stdio-owner-crash.cjs' });
  await build({ ...common, entryPoints: ['tests/fixtures/mcp-owner-crash.ts'], outfile: 'dist/tests/mcp-owner-crash.cjs' });
  await build({ ...common, entryPoints: ['tests/fixtures/toolkit-owner-crash.ts'], outfile: 'dist/tests/toolkit-owner-crash.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
  await build({ ...common, entryPoints: ['apps/server/src/main.ts'], outfile: 'dist/tests/toolkit-restart-main.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
  await copyFile('apps/server/src/migration.sql', 'dist/tests/migration.sql');
  await copyFile('apps/server/src/migration-2.sql', 'dist/tests/migration-2.sql');
  await copyFile('apps/server/src/migration-3.sql', 'dist/tests/migration-3.sql');
  await copyFile('apps/server/src/migration-4.sql', 'dist/tests/migration-4.sql');
  await copyFile('apps/server/src/migration-5.sql', 'dist/tests/migration-5.sql');
  await copyFile('apps/server/src/migration-6.sql', 'dist/tests/migration-6.sql');
  await copyFile('apps/server/src/migration-7.sql', 'dist/tests/migration-7.sql');
  await copyFile('apps/server/src/migration-8.sql', 'dist/tests/migration-8.sql');
  await copyFile('apps/server/src/migration-9.sql', 'dist/tests/migration-9.sql');
  await copyFile('apps/server/src/migration-10.sql', 'dist/tests/migration-10.sql');
  await copyFile('apps/server/src/migration-11.sql', 'dist/tests/migration-11.sql');
  await copyFile('apps/server/src/migration-12.sql', 'dist/tests/migration-12.sql');
  await copyFile('apps/server/src/migration-13.sql', 'dist/tests/migration-13.sql');
  await copyFile('apps/server/src/migration-14.sql', 'dist/tests/migration-14.sql');
  await copyFile('apps/server/src/migration-15.sql', 'dist/tests/migration-15.sql');
  await copyFile('apps/server/src/migration-16.sql', 'dist/tests/migration-16.sql');
  await copyFile('apps/server/src/migration-17.sql', 'dist/tests/migration-17.sql');
  await copyFile('apps/server/src/migration-18.sql', 'dist/tests/migration-18.sql');
  await copyFile('apps/server/src/migration-19.sql', 'dist/tests/migration-19.sql');
  await copyFile('apps/server/src/migration-20.sql', 'dist/tests/migration-20.sql');
  await copyFile('apps/server/src/migration-21.sql', 'dist/tests/migration-21.sql');
  await copyFile('apps/server/src/migration-22.sql', 'dist/tests/migration-22.sql');
  await copyFile('apps/server/src/migration-23.sql', 'dist/tests/migration-23.sql');
  await copyFile('apps/server/src/migration-24.sql', 'dist/tests/migration-24.sql');
}

await build({ ...common, entryPoints: ['scripts/evaluate-conversation.ts'], outfile: 'dist/tests/evaluate-conversation.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-initiative.ts'], outfile: 'dist/tests/evaluate-initiative.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-personal-agenda.ts'], outfile: 'dist/tests/evaluate-personal-agenda.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-research-performance.ts'], outfile: 'dist/tests/evaluate-research-performance.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-history-follow-up.ts'], outfile: 'dist/tests/evaluate-history-follow-up.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-context-selection.ts'], outfile: 'dist/tests/evaluate-context-selection.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-adaptive-recall.ts'], outfile: 'dist/tests/evaluate-adaptive-recall.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-recall-answers.ts'], outfile: 'dist/tests/evaluate-recall-answers.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-memory-embedding.ts'], outfile: 'dist/tests/evaluate-memory-embedding.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-memory-reviews.ts'], outfile: 'dist/tests/evaluate-memory-reviews.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/seed-memory-ui.ts'], outfile: 'dist/tests/seed-memory-ui.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/seed-memory-insights.ts'], outfile: 'dist/tests/seed-memory-insights.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/test-engine-package.ts'], outfile: 'dist/tests/test-engine-package.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-images.ts'], outfile: 'dist/tests/evaluate-images.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });

await build({ ...common, entryPoints: ['scripts/check-codex.ts'], outfile: 'dist/tests/check-codex.cjs' });
await build({ ...common, entryPoints: ['scripts/test-opencode-boundary.ts'], outfile: 'dist/tests/test-opencode-boundary.cjs' });
await build({ ...common, entryPoints: ['scripts/test-local-model.ts'], outfile: 'dist/tests/test-local-model.cjs' });
await build({ ...common, entryPoints: ['scripts/evaluate-local-task.ts'], outfile: 'dist/tests/evaluate-local-task.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-memory-review.ts'], outfile: 'dist/tests/evaluate-memory-review.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/test-opencode-boundary-extended.ts'], outfile: 'dist/tests/test-opencode-boundary-extended.cjs', external: ['@napi-rs/canvas'] });
await build({ ...common, entryPoints: ['scripts/evaluate-codex.ts'], outfile: 'dist/tests/evaluate-codex.cjs' });
await build({ ...common, entryPoints: ['scripts/evaluate-codex-controls.ts'], outfile: 'dist/tests/evaluate-codex-controls.cjs' });
await build({ ...common, entryPoints: ['scripts/evaluate-codex-proposals.ts'], outfile: 'dist/tests/evaluate-codex-proposals.cjs' });
await build({ ...common, entryPoints: ['scripts/evaluate-codex-task.ts'], outfile: 'dist/tests/evaluate-codex-task.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-background-task.ts'], outfile: 'dist/tests/evaluate-background-task.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-conversational-voice.ts'], outfile: 'dist/tests/evaluate-conversational-voice.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/benchmark-task-admission.ts'], outfile: 'dist/tests/benchmark-task-admission.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-native-capabilities.ts'], outfile: 'dist/tests/evaluate-native-capabilities.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-conversation-continuity.ts'], outfile: 'dist/tests/evaluate-conversation-continuity.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/simulate.ts'], outfile: 'dist/tests/simulate.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/benchmark-retrieval.ts'], outfile: 'dist/tests/benchmark-retrieval.cjs', external: ['better-sqlite3', 'sqlite-vec'] });
await build({ ...common, entryPoints: ['scripts/benchmark-task-memory.ts'], outfile: 'dist/tests/benchmark-task-memory.cjs', external: ['better-sqlite3', 'sqlite-vec'] });

await build({ ...common, entryPoints: ['scripts/export-tool-reference.ts'], outfile: 'dist/tests/export-tool-reference.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/stop-server.ts'], outfile: 'dist/server/stop-server.cjs' });
await build({ ...common, entryPoints: ['apps/server/src/self-change/release-source.ts'], outfile: 'dist/server/release-source.cjs' });
await build({ ...common, entryPoints: ['scripts/test-managed-source.ts'], outfile: 'dist/tests/test-managed-source.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/test-installed-self-change.ts'], outfile: 'dist/tests/test-installed-self-change.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/test-bootstrap-recovery.ts'], outfile: 'dist/tests/test-bootstrap-recovery.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/evaluate-installed-live-change.ts'], outfile: 'dist/tests/evaluate-installed-live-change.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/seed-conversation-ui.ts'], outfile: 'dist/tests/seed-conversation-ui.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await build({ ...common, entryPoints: ['scripts/cleanup-backups.ts'], outfile: 'dist/server/cleanup-backups.cjs' });

await build({ ...common, entryPoints: ['scripts/evaluate-shared-chat.ts'], outfile: 'dist/tests/evaluate-shared-chat.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core', '@napi-rs/canvas'] });
await build({ ...common, entryPoints: ['scripts/test-install-recovery-native.ts'], outfile: 'dist/tests/test-install-recovery-native.cjs', external: ['better-sqlite3', 'sqlite-vec', 'playwright-core'] });
await rm('dist/plugin-host',{recursive:true,force:true});await mkdir('dist/plugin-host',{recursive:true});
for(const file of ['AdaJob.exe','AdaJob.exe.config','AdaDataDirectory.exe','AdaDataDirectory.exe.config','data-protection-worker.cjs','plugin-worker.cjs','plugin-git-worker.cjs','plugin-upgrade-worker.cjs','plugin-build-worker.cjs','install-recovery-worker.cjs','builtin-inventory.json','runtime.json'])await copyFile('dist/server/'+file,'dist/plugin-host/'+file);
await cp('dist/server/plugins','dist/plugin-host/plugins',{recursive:true});await copyFile(process.execPath,'dist/plugin-host/node.exe');
