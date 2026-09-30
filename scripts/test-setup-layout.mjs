import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, copyFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname } from 'node:path';

const fixture = await mkdtemp(join(tmpdir(), 'Ada setup layout '));
const packageDirectory = resolve(process.env.ADA_PACKAGE_DIR ?? 'release/Ada');
const sourceLayout = process.argv.includes('--source');
const output = resolve('artifacts/setup-layout-' + (sourceLayout ? 'source' : 'packaged'));
await mkdir(output, { recursive: true });
const env = { ...process.env, ADA_SETUP_TEST: '1', ADA_SETUP_DATA_DIR: join(fixture, 'data'), ADA_DATA_DIR: join(fixture, 'data') };
delete env.ELECTRON_RUN_AS_NODE;
const desktop = await electron.launch({ executablePath: join(packageDirectory, 'Ada.exe'), args: ['--ada-setup'], env, timeout: 30000 });
const samples = [];
try {
  const page = await desktop.firstWindow();
  await page.locator('#action').waitFor();
  if (sourceLayout) {
    const packagedSetup = await page.evaluate(() => decodeURIComponent(new URL(location.href).pathname).replace(/^\/(\w:)/, '$1'));
    const files = join(fixture, 'setup');
    await mkdir(files);
    for (const name of ['index.html', 'style.css']) await copyFile(resolve('apps/desktop/src/setup', name), join(files, name));
    for (const name of ['renderer.js', 'ada.svg']) await copyFile(join(dirname(packagedSetup), name), join(files, name));
    await desktop.evaluate(async ({ BrowserWindow }, file) => { await BrowserWindow.getAllWindows()[0].loadFile(file, { query: { version: '0.6.1' } }); }, join(files, 'index.html'));
    await page.locator('#action').waitFor();
  }
  await desktop.evaluate(({ BrowserWindow }) => {
    const view = BrowserWindow.getAllWindows()[0];
    view.setResizable(true);
    view.show();
  });
  await page.locator('#component-client').uncheck();
  await page.locator('#component-server').uncheck();
  assert.equal(await page.locator('#action').isDisabled(), true, 'No component means no installation');
  await page.locator('#component-client').check();
  assert.equal(await page.locator('#action').isEnabled(), true, 'Client-only installation is available');
  await page.locator('#component-client').uncheck();
  await page.locator('#component-server').check();
  assert.equal(await page.locator('#action').isEnabled(), true, 'Server-only installation is available');
  await page.locator('#component-client').check();
  for (const [width, height, zoom] of [[700,650,1], [620,590,1], [700,650,1.25], [620,590,1.25]]) {
    await desktop.evaluate(({ BrowserWindow }, value) => {
      const view = BrowserWindow.getAllWindows()[0];
      view.setSize(value.width, value.height);
      view.webContents.setZoomFactor(value.zoom);
    }, { width, height, zoom });
    await page.waitForFunction(({ width, height, zoom }) => Math.abs(innerWidth - width / zoom) < 2 && Math.abs(innerHeight - height / zoom) < 2, { width, height, zoom });
    for (const state of ['roles', 'progress', 'error', 'long-error', 'completed']) {
      await page.evaluate(state => {
        const error = document.querySelector('#error');
        const progress = document.querySelector('#progress');
        const components = document.querySelector('#components');
        error.hidden = !state.includes('error');
        error.textContent = state === 'long-error' ? ('Ada could not finish setup. Check the selected installation folder and try again. ' + 'C:\\fixture\\long\\path\\app.previous\\locked-file.asar ').repeat(30) : 'A previous Ada process is still closing. Try again.';
        error.scrollTop = 0;
        progress.hidden = state !== 'progress';
        components.hidden = state === 'completed';
        document.querySelector('#status').textContent = 'Copying Ada';
        document.querySelector('#progress-fill').style.width = '50%';
        document.querySelector('#action').textContent = state === 'progress' ? 'Installing…' : state.includes('error') ? 'Try again' : state === 'completed' ? 'Open Ada' : 'Install Ada';
        document.querySelector('#action').disabled = state === 'progress';
        document.querySelector('#title').textContent = state === 'completed' ? 'Ada is ready' : 'Install Ada';
      }, state);
      if (state !== 'progress') {
        await page.locator('#action').focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
      }
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const geometry = await page.evaluate(() => {
        const rect = element => {
          const r = element.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height };
        };
        const action = document.querySelector('#action');
        const style = getComputedStyle(action);
        return { viewport: { width: innerWidth, height: innerHeight }, action: rect(action), roles: [...document.querySelectorAll('#components label')].map(rect), componentsHidden: document.querySelector('#components').hidden, rootOverflow: document.documentElement.scrollHeight > innerHeight, error: rect(document.querySelector('#error')), errorScroll: document.querySelector('#error').scrollHeight > document.querySelector('#error').clientHeight, errorTop: document.querySelector('#error').scrollTop, actionFlexShrink: style.flexShrink, focused: document.activeElement === action, outlineWidth: parseFloat(style.outlineWidth), outlineExtent: parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset), main: rect(document.querySelector('main')) };
      });
      samples.push({ width, height, zoom, state, ...geometry });
      const image = await desktop.evaluate(async ({ BrowserWindow }) => {
        const capture = await BrowserWindow.getAllWindows()[0].webContents.capturePage();
        return capture.toPNG().toString('base64');
      });
      await writeFile(join(output, `${width}-${height}-${zoom}-${state}.png`), Buffer.from(image, 'base64'));
    }
  }
  await writeFile(join(output, 'geometry.json'), JSON.stringify(samples, null, 2));
  const failures = [];
  for (const sample of samples) {
    const label = `${sample.width}×${sample.height} zoom ${sample.zoom} ${sample.state}`;
    if (Math.abs(sample.action.height - 44) > 0.6) failures.push(`${label}: action height ${sample.action.height.toFixed(2)}px, expected 44px`);
    const inset = sample.viewport.height - sample.action.bottom;
    if (inset < 23.5) failures.push(`${label}: bottom inset ${inset.toFixed(2)}px, expected at least 24px`);
    if (sample.rootOverflow) failures.push(`${label}: document exceeds the viewport`);
    if (sample.state !== 'progress' && (!sample.focused || sample.outlineWidth * sample.zoom < 1.9 || sample.action.bottom + sample.outlineExtent > sample.viewport.height)) failures.push(`${label}: focus outline is absent or clipped`);
    if (sample.state.includes('error') && sample.error.height < 55.5) failures.push(`${label}: error text has no readable area`);
    if (sample.state === 'long-error' && (!sample.errorScroll || sample.errorTop !== 0)) failures.push(`${label}: long error must scroll from its visible start`);
    if (!sample.componentsHidden && sample.roles.some(r => r.top < 0 || r.bottom > sample.viewport.height || r.left < 0 || r.right > sample.viewport.width)) failures.push(`${label}: role selection is clipped`);
  }
  console.log(JSON.stringify({ sourceLayout, samples: samples.length, failures, firstSample: samples[0], evidence: output }, null, 2));
  assert.deepEqual(failures, [], 'Installer layout must keep the primary action visible with a bottom inset');
} finally {
  await desktop.close();
  const target = resolve(fixture);
  assert.equal(dirname(target), resolve(tmpdir()));
  assert.ok(target.startsWith(join(resolve(tmpdir()), 'Ada setup layout ')));
  await rm(target, { recursive: true, force: true });
}
