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
const installedRoles = [];
async function verifyInstalledRoles() {
  for (const [name, components] of [['client-only', { client: true, server: false }], ['server-only', { client: false, server: true }], ['both', { client: true, server: true }]]) {
    const data = join(fixture, name);
    await mkdir(join(data, 'app'), { recursive: true });
    await writeFile(join(data, 'app', 'Ada.exe'), 'Fixture presence marker. Never executed.');
    await writeFile(join(data, 'installation.json'), JSON.stringify({ version: 1, components, startup: { clientAtLogin: false, serverAtLogin: false } }));
    const view = await electron.launch({ executablePath: join(packageDirectory, 'Ada.exe'), args: ['--ada-setup'], env: { ...env, ADA_SETUP_DATA_DIR: data, ADA_DATA_DIR: data }, timeout: 30000 });
    try {
      const page = await view.firstWindow();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.locator('#action').waitFor();
      let failure;
      try {
        await page.waitForFunction(expected => document.querySelector('#component-heading')?.textContent === 'Choose what to update' && document.querySelector('#component-client')?.checked === expected.client && document.querySelector('#component-server')?.checked === expected.server, components, { timeout: 4000 });
      } catch {
        failure = 'Initial renderer did not receive the existing installation roles';
      }
      const observed = await page.evaluate(() => ({ heading: document.querySelector('#component-heading').textContent, client: document.querySelector('#component-client').checked, server: document.querySelector('#component-server').checked }));
      installedRoles.push({ name, expected: components, observed, errors, failure });
      await writeFile(join(output, 'installed-roles.json'), JSON.stringify(installedRoles, null, 2));
      assert.equal(failure, undefined, JSON.stringify(installedRoles.at(-1)));
    } finally {
      await view.close();
    }
  }
}
async function verifyPendingLookup() {
  const data = join(fixture, 'pending-lookup');
  const view = await electron.launch({ executablePath: join(packageDirectory, 'Ada.exe'), args: ['--ada-setup'], env: { ...env, ADA_SETUP_DATA_DIR: data, ADA_DATA_DIR: data }, timeout: 30000 });
  try {
    const page = await view.firstWindow();
    await page.locator('#action').waitFor();
    await view.evaluate(async ({ ipcMain }) => {
      await new Promise(setImmediate);
      globalThis.setupLookupFixture = { lookups: [], installs: [] };
      ipcMain.removeHandler('setup:components');
      ipcMain.handle('setup:components', () => new Promise((resolve, reject) => globalThis.setupLookupFixture.lookups.push({ resolve, reject })));
      ipcMain.removeHandler('setup:install');
      ipcMain.handle('setup:install', (_event, components) => {
        globalThis.setupLookupFixture.installs.push(components);
        return { ok: true, components: { client: true, server: true } };
      });
    });
    await page.reload();
    await page.locator('#action').waitFor();
    const waitForLookup = expected => view.evaluate(async expected => {
      const deadline = Date.now() + 4000;
      while (globalThis.setupLookupFixture.lookups.length < expected && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 10));
      return globalThis.setupLookupFixture.lookups.length;
    }, expected);
    assert.equal(await waitForLookup(1), 1, 'Initial lookup reached the native handler');
    for (const selector of ['#action', '#component-client', '#component-server']) assert.equal(await page.locator(selector).isDisabled(), true, 'Pending lookup disables ' + selector);
    await page.locator('#action').dispatchEvent('click');
    assert.equal(await view.evaluate(() => globalThis.setupLookupFixture.installs.length), 0, 'Pending lookup cannot start an installation');
    await view.evaluate(() => globalThis.setupLookupFixture.lookups[0].reject(new Error('Fixture lookup failure')));
    await page.locator('#error').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#action').textContent(), 'Try again');
    for (const selector of ['#component-client', '#component-server']) assert.equal(await page.locator(selector).isDisabled(), true, 'Failed lookup keeps choices disabled');
    await page.locator('#action').click();
    await page.waitForFunction(() => document.querySelector('#action').disabled);
    assert.equal(await waitForLookup(2), 2, 'Retry reads components again');
    assert.equal(await view.evaluate(() => globalThis.setupLookupFixture.installs.length), 0, 'Retry does not install default components');
    await view.evaluate(() => globalThis.setupLookupFixture.lookups[1].resolve({ installed: true, components: { client: false, server: true }, sourceReview: { integrated: true } }));
    await page.waitForFunction(() => !document.querySelector('#action').disabled && !document.querySelector('#component-server').disabled);
    assert.equal(await page.locator('#component-client').isChecked(), false);
    assert.equal(await page.locator('#component-server').isChecked(), true);
    assert.equal(await page.locator('#action').textContent(), 'Install Ada');
    await page.locator('#action').click();
    await page.waitForFunction(() => document.querySelector('#action').textContent === 'Open Ada');
    const installs = await view.evaluate(() => globalThis.setupLookupFixture.installs);
    assert.deepEqual(installs, [{ client: false, server: true }], 'Only detected selected components are requested');
    await writeFile(join(output, 'pending-lookup.json'), JSON.stringify({ pendingBlocked: true, failedLookupRetried: true, lookupCount: 2, installs, mergedClientCompletionLabel: 'Open Ada' }, null, 2));
  } finally {
    await view.close();
  }
}
async function verifyPersonalSource() {
  const data = join(fixture, 'personal-source');
  const view = await electron.launch({ executablePath: join(packageDirectory, 'Ada.exe'), args: ['--ada-setup'], env: { ...env, ADA_SETUP_DATA_DIR: data, ADA_DATA_DIR: data }, timeout: 30000 });
  try {
    const mainPage = await view.firstWindow();
    const opened = view.waitForEvent('window');
    await mainPage.locator('#personal-open').click();
    let page = await opened;
    if (sourceLayout) await page.addStyleTag({ path: resolve('dist/desktop/setup/style.css') });
    await page.waitForFunction(() => !document.querySelector('#personal-save').disabled);
    assert.equal(await page.locator('input[name="personal-mode"]').count(), 3);
    for (const [width, height] of [[620, 590], [700, 650]]) {
      await view.evaluate(({ BrowserWindow }, size) => { const window = BrowserWindow.getAllWindows().find(view => view.webContents.getURL().includes('panel=source')); window.setResizable(true); window.setSize(size.width, size.height); }, { width, height });
      for (const mode of ['local', 'manual', 'github-cli']) {
        await page.locator(`input[name="personal-mode"][value="${mode}"]`).check();
        const type = await page.locator('#personal-modes strong').first().evaluate(element => { const style = getComputedStyle(element); return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight }; });
        assert.match(type.family, /Segoe UI/); assert.equal(type.size, '14px'); assert.equal(type.weight, '600');
        await page.locator('#personal-save').scrollIntoViewIfNeeded();
        const rect = await page.locator('#personal-save').boundingBox(); assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= height);
        const title = await page.locator('#source-manager>h2').boundingBox();
        assert.ok(title && title.y >= 58 && title.y + title.height <= height, 'Personal source title stays outside its scrolling body.');
        const body = await page.locator('.source-manager-body').boundingBox();
        assert.ok(body && title.y + title.height <= body.y && body.y + body.height <= rect.y, 'Only the personal source body scrolls between its title and actions.');
        await page.screenshot({ path: join(output, `personal-${width}-${mode}.png`) });
      }
    }
    await page.locator('input[value="manual"]').check();
    await page.locator('#personal-url').fill('https://github.com/fixture-owner/ada');
    const closed = page.waitForEvent('close');
    await page.locator('#personal-save').click();
    await closed;
    const saved = JSON.parse(await (await import('node:fs/promises')).readFile(join(data, 'personal-source.json'), 'utf8'));
    assert.deepEqual(saved, { version: 1, mode: 'manual', repository: 'https://github.com/fixture-owner/ada' });
    const reopened = view.waitForEvent('window');
    await mainPage.locator('#personal-open').click(); page = await reopened;
    await page.waitForFunction(() => !document.querySelector('#personal-save').disabled);
    assert.equal(await page.locator('#personal-url').inputValue(), saved.repository);
    await page.locator('#personal-url').fill('https://secret@github.com/fixture-owner/ada'); await page.locator('#personal-save').click();
    await page.locator('#personal-error').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#personal-url').inputValue(), 'https://secret@github.com/fixture-owner/ada');
    assert.equal(JSON.parse(await (await import('node:fs/promises')).readFile(join(data, 'personal-source.json'), 'utf8')).repository, saved.repository);
  } finally { await view.close(); }
}
let desktop;
const samples = [];
try {
  if (!process.argv.includes('--pending-only')) await verifyInstalledRoles();
  if (!process.argv.includes('--roles-only')) await verifyPendingLookup();
  if (!process.argv.includes('--roles-only') && !process.argv.includes('--pending-only')) await verifyPersonalSource();
  if (!process.argv.includes('--roles-only') && !process.argv.includes('--pending-only')) {
    desktop = await electron.launch({ executablePath: join(packageDirectory, 'Ada.exe'), args: ['--ada-setup'], env, timeout: 30000 });
    const page = await desktop.firstWindow();
    await page.locator('#action').waitFor();
    if (sourceLayout) {
      const packagedSetup = await page.evaluate(() => decodeURIComponent(new URL(location.href).pathname).replace(/^\/(\w:)/, '$1'));
      const files = join(fixture, 'setup');
      await mkdir(files);
      await copyFile(resolve('apps/desktop/src/setup/index.html'), join(files, 'index.html'));
      await copyFile(resolve('dist/desktop/setup/style.css'), join(files, 'style.css'));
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
          document.querySelector('#source-choice').hidden = state !== 'source-choice';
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
  } else {
    console.log(JSON.stringify({ installedRoles, evidence: output }, null, 2));
  }
} finally {
  await desktop?.close();
  const target = resolve(fixture);
  assert.equal(dirname(target), resolve(tmpdir()));
  assert.ok(target.startsWith(join(resolve(tmpdir()), 'Ada setup layout ')));
  await rm(target, { recursive: true, force: true });
}
