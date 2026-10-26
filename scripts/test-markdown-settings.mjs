import { _electron as electron } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createServer } from 'node:http';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
import { productPreviewFixture } from './product-preview-fixture.mjs';
import { requireDesktopEntry } from './desktop-preflight.mjs';
import { backgroundDesktop } from './background-desktop.mjs';
import { pluginPreviewFixture } from './plugin-preview-fixture.mjs';

await requireDesktopEntry();
const directory = await mkdtemp(join(tmpdir(), 'Ada markdown settings ')), fixture = productPreviewFixture();
fixture.models.connections.openrouter = true;
const instanceId = randomUUID(), token = randomBytes(32).toString('hex');
const text = '# Your ideas\n\n**Keep it readable.**\n\n- Markdown in chat\n- Consistent settings\n\n| Feature | State |\n| --- | --- |\n| Reading | Ready |\n\n```js\nconst safe = true;\n```\n\n[More ideas](notes/more.md)\n\n[Unsafe](javascript:alert(1))\n\n<img src="https://example.invalid/track" onerror="alert(1)">';
const bytes = Buffer.from(text), file = { path: 'ada-only-ideas.md', hash: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
const moreBytes = Buffer.from('# More ideas\n\n[Back to ideas](../ada-only-ideas.md)');
const more = { path: 'notes/more.md', hash: createHash('sha256').update(moreBytes).digest('hex'), bytes: moreBytes.length };
const task = fixture.snapshot.tasks[0];
fixture.snapshot.tasks = [task]; task.continuation.result = { summary: 'Your ideas are ready.', files: [file, more] };
fixture.snapshot.handling[0].consequences[0].text = '**Here are your ideas.**\n\n[Your ideas shared with Ada](ada-only-ideas.md)\n\n[Missing file](missing.md)\n\n[Unsafe](javascript:alert(1))';
const artifactRequests = [];
const googleAuthorizations = [];
const plugins = await pluginPreviewFixture({ instanceId, action: async (command, states) => {
  const id = command.binding.package.id;
  if (id === 'ada.google-calendar' && command.action === 'authorize') {
    googleAuthorizations.push(command.arguments.access);
    states[id] = { ...states[id], permissions: { calendar: command.arguments.access, tasks: command.arguments.access } };
    return { url: 'https://accounts.google.com/o/oauth2/v2/auth?fixture=true' };
  }
  return states[id];
} });
plugins.states['ada.google-calendar'] = { configured: true, connected: true, authorizing: false, authorizationPending: false, access: 'ready', tasks: { access: 'ready' }, permissions: { calendar: 'read-only', tasks: 'read-only' } };
const server = createServer((req, res) => { void (async () => {
  if (req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401).end(); return; }
  const url = new URL(req.url, 'http://localhost');
  const answer = value => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
  if (url.pathname === '/v1/health') answer({ version: 1, instanceId });
  else if (await plugins.handle(req, res, url)) return;
  else if (url.pathname === '/v1/models/search') answer({ configured: false });
  else if (url.pathname === '/v1/tasks/artifact') {
    const path = url.searchParams.get('path'); artifactRequests.push(path);
    const entry = path === file.path ? file : path === more.path ? more : undefined;
    if (!entry || url.searchParams.get('id') !== task.id) { res.writeHead(404).end(); return; }
    answer({ taskId: task.id, ...entry, files: [file, more], mediaType: 'text/plain', base64: (entry === file ? bytes : moreBytes).toString('base64') });
  } else fixture.handle(req, res, url);
})().catch(error => { if (!res.headersSent) res.writeHead(500); res.end(JSON.stringify({ message: error.message })); }); });
await new Promise(done => server.listen(0, '127.0.0.1', done));
await writeFile(join(directory, 'connection.json'), JSON.stringify({ version: 1, instanceId, token, port: server.address().port, pid: process.pid }));
await mkdir(join(directory, 'desktop'), { recursive: true });
await writeFile(join(directory, 'desktop/input.json'), JSON.stringify({ version: 1, draft: '', outbox: [], shortcut: 'Control+Alt+Shift+F9', alertPreferences: { muted: true, volume: 0, tasks: false, messages: false, taskSound: 'none', messageSound: 'none' } }));
await writeFile(join(directory, 'external-projects.json'), JSON.stringify({ version: 1, projects: [
  { id: 'fixture', name: 'Icon fixture', purpose: 'Native icon extraction without launching.', sourceRoot: resolve('.'), launcher: { executable: resolve('node_modules/electron/dist/electron.exe'), arguments: [], cwd: resolve('.') }, capabilities: [], documentation: [] },
  { id: 'missing', name: 'Missing app', purpose: 'Icon fallback.', sourceRoot: null, launcher: null, capabilities: [], documentation: [] },
] }));
const env = { ...process.env, ADA_DATA_DIR: directory, ADA_NODE_PATH: process.execPath }; delete env.ELECTRON_RUN_AS_NODE;
let desktop;
const until = async check => { const deadline = Date.now() + 15_000; while (!await check()) { assert.ok(Date.now() < deadline, 'Expected desktop state.'); await new Promise(done => setTimeout(done, 25)); } };
try {
  const packaged = process.env.ADA_PACKAGE_DIR;
  desktop = await electron.launch({ executablePath: resolve(packaged ? join(packaged, 'Ada.exe') : 'node_modules/electron/dist/electron.exe'), args: [...packaged ? [] : [resolve('dist/desktop/main.cjs')], '--background', '--mute-audio', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env });
  await desktop.evaluate(({ shell }) => { shell.openExternal = async url => { if (new URL(url).origin !== 'https://accounts.google.com') throw new Error('Unexpected external link in the fixture.'); }; });
  await desktop.firstWindow(); await until(() => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
  await backgroundDesktop(desktop);
  const page = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  await until(() => page.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  const rail = desktop.windows().find(page => page.url().endsWith('?navigation'));
  assert.ok(rail);
  const errors = []; page.on('pageerror', error => errors.push(error.message));
  await page.evaluate(() => window.ada.setKeepOpen(true));
  await rail.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('dialog', { name: 'Settings', exact: true }).waitFor();
  await page.getByRole('tab', { name: 'AI providers', exact: true }).click();
  await page.locator('.provider-key-entry input').first().waitFor();
  const typography = await page.evaluate(() => {
    const style = selector => { const value = getComputedStyle(document.querySelector(selector)); return { family: value.fontFamily, size: value.fontSize, weight: value.fontWeight, lineHeight: value.lineHeight }; };
    return { category: style('#settings-tab-connectors'), navigation: style('#model-panel-title'), provider: style('.provider-key-entry input') };
  });
  assert.equal(typography.category.family, typography.provider.family); assert.equal(typography.category.size, typography.provider.size); assert.equal(typography.category.weight, '600'); assert.equal(typography.provider.weight, '500');
  assert.equal(typography.navigation.size, '16px', 'Models and Settings use the shared view-heading scale.');
  assert.equal(typography.navigation.weight, '600');
  assert.equal(typography.provider.family, typography.navigation.family, 'Fields must inherit the UI font.');
  const fontSession = await desktop.context().newCDPSession(page);
  await fontSession.send('DOM.enable'); await fontSession.send('CSS.enable');
  const { root } = await fontSession.send('DOM.getDocument');
  const { nodeId } = await fontSession.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#settings-tab-connectors' });
  const platformFonts = await fontSession.send('CSS.getPlatformFontsForNode', { nodeId });
  console.log(JSON.stringify({ platformFonts }));
  await fontSession.detach();
  const accessibility = await new AxeBuilder({ page }).setLegacyMode().include('.model-panel').withTags(['wcag2a', 'wcag2aa']).analyze();
  assert.deepEqual(accessibility.violations.map(rule => rule.id), []);
  assert.equal(await page.locator('.connection-status[data-connected=true] .ui-icon').count(), 1);
  await mkdir('artifacts/markdown', { recursive: true });
  assert.equal(await page.locator('.provider-key-form > label').filter({ hasText: /^API key$/ }).count(), 0, 'API key is named once inside its field, with an accessible label.');
  const sectionType = [];
  for (const category of ['AI providers', 'Local models', 'Memory', 'General', 'Sound']) {
    await page.getByRole('tab', { name: category, exact: true }).click();
    const panel = page.getByRole('tabpanel').filter({ visible: true });
    await panel.locator('h3').first().waitFor();
    if (['Memory', 'General', 'Sound'].includes(category)) {
      const gap = await panel.evaluate(panel => panel.querySelector('label:has([role=switch])').getBoundingClientRect().top - panel.querySelector('h3').getBoundingClientRect().bottom);
      assert.equal(gap, 20, `${category} heading-to-toggle spacing`);
    }
    sectionType.push(await panel.locator('h3').first().evaluate(element => { const style = getComputedStyle(element); return [style.fontFamily, style.fontSize, style.fontWeight, style.lineHeight]; }));
    for (const toggle of await panel.getByRole('switch').all()) {
      const geometry = await toggle.evaluate(element => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }));
      assert.deepEqual(geometry, { width: 36, height: 22 });
    }
    const audit = await new AxeBuilder({ page }).setLegacyMode().include('.model-panel').withTags(['wcag2a', 'wcag2aa']).analyze();
    assert.deepEqual(audit.violations.map(rule => rule.id), [], `${category} accessibility`);
    await page.screenshot({ path: `artifacts/markdown/${category.toLowerCase().replaceAll(' ', '-')}.png` });
    if (category === 'Memory') {
      await page.getByRole('combobox', { name: 'Provider', exact: true }).waitFor();
      await page.getByRole('combobox', { name: 'Dimensions', exact: true }).waitFor();
      assert.equal(await panel.locator('.disclosure-trigger').count(), 0);
    }
  }
  assert.ok(sectionType.every(value => JSON.stringify(value) === JSON.stringify(sectionType[0])), 'Every Settings section uses the same heading typography.');
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await page.waitForTimeout(900);
  const automaticGeneral = await page.locator('.model-panel-scroll').evaluate(element => ({ viewport: innerHeight, height: element.clientHeight, content: element.scrollHeight, inner: element.firstElementChild.getBoundingClientRect().height }));
  console.log(JSON.stringify({ automaticGeneral }));
  await page.screenshot({ path: 'artifacts/markdown/general-automatic.png' });
  assert.ok(automaticGeneral.content > automaticGeneral.height, 'The full shortcut list uses the Settings scrolling region.');
  const shortcutDialog = page.getByRole('region', { name: 'Keyboard shortcuts', exact: true });
  assert.equal(await page.getByRole('dialog', { name: 'View shortcuts', exact: true }).count(), 0);
  await shortcutDialog.getByRole('button', { name: 'Record Tasks shortcut', exact: true }).click();
  await page.keyboard.press('Control+Alt+t');
  await shortcutDialog.getByRole('button', { name: 'Record Tasks shortcut', exact: true }).filter({ hasText: 'Ctrl+Alt+T' }).waitFor();
  const shortcutSpacing = await shortcutDialog.evaluate(section => { const rows = section.querySelector('.navigation-shortcut-list').getBoundingClientRect(), help = section.querySelector('.setting-detail').getBoundingClientRect(), reset = [...section.querySelectorAll('button')].at(-1).getBoundingClientRect(); return { before: help.top - rows.bottom, after: reset.top - help.bottom }; });
  assert.ok(shortcutSpacing.before >= 16 && shortcutSpacing.after >= 16);
  await page.keyboard.press('Control+2');
  assert.equal(await rail.getByRole('button', { name: 'Settings', exact: true }).getAttribute('aria-current'), 'page', 'The superseded default no longer switches views.');
  await page.keyboard.press('Control+Alt+t');
  await until(async () => await rail.getByRole('button', { name: 'Tasks', exact: true }).getAttribute('aria-current') === 'page');
  await page.keyboard.press('Control+8');
  await page.getByRole('tab', { name: 'General', exact: true }).waitFor();
  await page.evaluate(() => new Promise(resolve => {
    let previous = '', stable = 0;
    const sample = () => { const bounds = `${innerWidth}/${innerHeight}`; stable = bounds === previous ? stable + 1 : 0; previous = bounds; if (stable >= 10) resolve(); else setTimeout(sample, 20); };
    sample();
  }));
  assert.equal(JSON.parse(await readFile(join(directory, 'desktop/input.json'), 'utf8')).navigationShortcuts.tasks, 'Ctrl+Alt+T');
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await page.evaluate(() => { window.resizeFocusBefore = document.activeElement; window.resizeSelectionBefore = getSelection()?.toString() ?? ''; });
  const compactSize = await page.evaluate(() => [innerWidth, innerHeight]);
  await page.keyboard.press('Control+Shift+e');
  await page.getByRole('button', { name: 'Compact window', exact: true }).waitFor();
  await until(() => page.evaluate(([width, height]) => innerWidth > width && innerHeight > height, compactSize));
  await page.keyboard.press('Control+Shift+e');
  await page.getByRole('button', { name: 'Expand window', exact: true }).waitFor();
  await until(() => page.evaluate(([width, height]) => Math.abs(innerWidth - width) <= 1 && Math.abs(innerHeight - height) <= 1, compactSize));
  assert.equal(await page.evaluate(() => document.activeElement === window.resizeFocusBefore && (getSelection()?.toString() ?? '') === window.resizeSelectionBefore), true, 'Ctrl+Shift+E preserves focus and selection.');
  assert.equal(await page.locator('.composer textarea').evaluate(element => getComputedStyle(element).fontWeight), '400');
  await page.waitForTimeout(200);
  await page.evaluate(() => {
    window.scrollbarFrames = [];
    window.scrollbarProbe = new MutationObserver(() => { const element = document.querySelector('.model-panel-scroll'); window.scrollbarFrames.push({ pending: element?.getAttribute('data-scrollbar-pending'), gutter: element && getComputedStyle(element).scrollbarGutter }); });
    window.scrollbarProbe.observe(document.querySelector('.model-panel-scroll'), { attributes: true });
  });
  await page.keyboard.press('Control+Shift+e');
  await page.getByRole('button', { name: 'Compact window', exact: true }).waitFor();
  await page.waitForTimeout(650);
  await page.keyboard.press('Control+Shift+e');
  await page.getByRole('button', { name: 'Expand window', exact: true }).waitFor();
  await page.getByRole('tab', { name: 'AI providers', exact: true }).click();
  await page.waitForTimeout(1100);
  const scrollbarFrames = await page.evaluate(() => { window.scrollbarProbe.disconnect(); return window.scrollbarFrames; });
  assert.ok(scrollbarFrames.length > 0, 'Native resize updates scrollbar state.');
  assert.equal(await page.locator('.model-panel-scroll').getAttribute('data-scrollbar-pending'), null);
  assert.ok(scrollbarFrames.every(frame => frame.gutter === 'auto'), 'Empty scrollbar space is not permanently reserved.');
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, width) => { const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html'); view.emit('will-resize'); view.setSize(width, 580); view.emit('resized'); }, width);
    await new Promise(done => setTimeout(done, 300));
    assert.equal(await page.evaluate(() => innerWidth), width);
    await page.screenshot({ path: `artifacts/markdown/settings-${width}.png` });
    assert.equal(await page.getByRole('region', { name: 'Google Calendar connection', exact: true }).count(), 0, 'Plugin settings stay out of AI providers.');
    await page.getByRole('tab', { name: 'Plugins', exact: true }).click();
    const library = page.getByRole('region', { name: 'Plugin library', exact: true });
    for (const [name, title, region] of [['google', 'Google Calendar and Tasks', 'Google Calendar connection'], ['discord', 'Discord', 'Discord connection']]) {
      await library.getByRole('button', { name: title, exact: true }).click();
      const section = page.getByRole('region', { name: region, exact: true });
      await section.waitFor();
      await section.scrollIntoViewIfNeeded();
      const mark = section.locator('h4 .brand-icon img');
      assert.ok(await mark.evaluate(image => image.complete && image.naturalWidth > 0));
      assert.ok(await section.evaluate(element => element.scrollWidth <= element.clientWidth));
      const heading = await section.locator('h4').evaluate(element => { const style = getComputedStyle(element); const icon = element.querySelector('.brand-icon').getBoundingClientRect(); const rect = element.getBoundingClientRect(); return { family: style.fontFamily, size: style.fontSize, weight: style.fontWeight, icon: icon.width, centered: Math.abs(icon.y + icon.height / 2 - rect.y - rect.height / 2) < 1 }; });
      assert.equal(heading.family, typography.provider.family); assert.equal(heading.size, '14px'); assert.equal(heading.weight, '600'); assert.equal(heading.icon, 18); assert.equal(heading.centered, true);
      await page.screenshot({ path: 'artifacts/markdown/' + name + '-' + width + '.png' });
      if (name === 'google') {
        await section.getByRole('button', { name: 'Allow changes', exact: true }).click();
        await section.getByRole('button', { name: 'Use read-only access', exact: true }).waitFor();
        assert.equal(await section.getByText('Read and write', { exact: true }).count(), 2);
        await section.getByRole('button', { name: 'Use read-only access', exact: true }).click();
        await section.getByRole('button', { name: 'Allow changes', exact: true }).waitFor();
        assert.deepEqual(googleAuthorizations.slice(-2), ['read-write', 'read-only']);
      }
      await library.getByRole('button', { name: 'Back to plugins', exact: true }).click();
    }
    assert.ok(await page.locator('.settings-categories').evaluate(element => element.scrollWidth <= element.clientWidth));
    await page.getByRole('tab', { name: 'Memory', exact: true }).click();
    await page.getByRole('button', { name: 'Set master password', exact: true }).click();
    const security = page.getByRole('dialog', { name: 'Encrypt this PC', exact: true });
    await security.getByLabel('Master password', { exact: true }).fill('disposable UI password fixture');
    await security.getByLabel('Confirm master password', { exact: true }).fill('different UI password fixture');
    await security.getByRole('button', { name: 'Encrypt and restart', exact: true }).click();
    await security.getByText('The master passwords do not match.', { exact: true }).waitFor();
    assert.ok(await security.evaluate(element => element.scrollWidth <= element.clientWidth));
    const field = await security.locator('input').first().evaluate(element => { const style = getComputedStyle(element); return { family: style.fontFamily, size: style.fontSize }; });
    assert.equal(field.family, typography.provider.family); assert.equal(field.size, typography.provider.size);
    const securityAudit = await new AxeBuilder({ page }).setLegacyMode().include('.app-dialog').withTags(['wcag2a', 'wcag2aa']).analyze();
    assert.deepEqual(securityAudit.violations.map(rule => rule.id), []);
    await page.screenshot({ path: `artifacts/markdown/data-protection-${width}.png` });
    await security.getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.getByRole('button', { name: 'Set master password', exact: true }).click();
    assert.equal(await security.getByLabel('Master password', { exact: true }).inputValue(), '');
    assert.equal(await security.getByLabel('Confirm master password', { exact: true }).inputValue(), '');
    await page.keyboard.press('Escape');
    await security.waitFor({ state: 'detached' });
    await page.getByRole('tab', { name: 'AI providers', exact: true }).click();
  }
  await page.getByRole('tab', { name: 'General', exact: true }).click();
  await page.waitForTimeout(700);
  const generalGeometry = await page.locator('.model-panel-scroll').evaluate(element => ({ height: element.clientHeight, content: element.scrollHeight, inner: element.firstElementChild.getBoundingClientRect().height }));
  console.log(JSON.stringify({ generalGeometry }));
  assert.ok(generalGeometry.content > generalGeometry.height, 'All shortcut rows remain in the single Settings scroller.');
  const autoHide = page.getByRole('switch', { name: 'Hide Ada when it loses focus', exact: true });
  await autoHide.uncheck();
  await until(async () => !await autoHide.isDisabled());
  assert.equal(JSON.parse(await readFile(join(directory, 'desktop/input.json'), 'utf8')).autoHide, false);
  await page.evaluate(() => window.ada.setKeepOpen(false));
  await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').blur());
  await new Promise(done => setTimeout(done, 900));
  assert.equal(await desktop.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').isVisible()), true);
  await page.screenshot({ path: 'artifacts/markdown/general.png' });
  await page.locator('.model-trigger').click();
  assert.equal(await page.locator('.ada-response strong').filter({ hasText: 'Here are your ideas.' }).innerText(), 'Here are your ideas.');
  assert.equal(await page.getByRole('link', { name: 'Missing file', exact: true }).count(), 0);
  assert.equal(await page.locator('a[href^="javascript:"]').count(), 0);
  assert.equal(await page.evaluate(() => window.ada.openExternalLink('file:///C:/Windows/win.ini').then(() => false, () => true)), true);
  assert.equal(await page.evaluate(() => window.ada.setAutoHide('false').then(() => false, () => true)), true);
  await page.locator('.delivered-file .markdown-body h1').first().waitFor();
  await page.screenshot({ path: 'artifacts/markdown/chat.png' });
  await page.getByRole('link', { name: 'Your ideas shared with Ada', exact: true }).click();
  await until(() => desktop.windows().some(page => page.url().includes('?artifact=')));
  let view = desktop.windows().find(page => page.url().includes('?artifact='));
  await view.getByRole('heading', { name: 'Your ideas', exact: true }).waitFor();
  assert.equal(await view.locator('.markdown-body table td').first().innerText(), 'Reading');
  assert.match(await view.locator('.markdown-body pre code').innerText(), /const safe = true/);
  assert.equal(await view.locator('.markdown-body script, .markdown-body img, .markdown-body a[href^="javascript:"]').count(), 0);
  await view.getByRole('link', { name: 'More ideas', exact: true }).click();
  await until(() => desktop.windows().length >= 4);
  const moreView = desktop.windows().find(page => page !== view && page.url().includes('?artifact='));
  await moreView.getByRole('heading', { name: 'More ideas', exact: true }).waitFor();
  await moreView.getByRole('link', { name: 'Back to ideas', exact: true }).click();
  const savedPath = join(directory, 'copy.md');
  await desktop.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }); }, savedPath);
  await view.getByRole('button', { name: 'Save a copy', exact: true }).click(); await view.getByText('Copy saved', { exact: true }).waitFor();
  assert.equal(await readFile(savedPath, 'utf8'), text);
  await page.getByRole('button', { name: 'Open ada-only-ideas.md', exact: true }).click();
  assert.equal(desktop.windows().filter(page => page.url().includes('?artifact=')).length, 2, 'Open reuses the rendered file window.');
  for (const width of [460, 760]) {
    await desktop.evaluate(({ BrowserWindow }, { url, width }) => BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === url).setSize(width, 580), { url: view.url(), width });
    await view.screenshot({ path: `artifacts/markdown/view-${width}.png` });
    assert.ok(await view.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  assert.ok(artifactRequests.every(path => [file.path, more.path].includes(path)), 'Only delivered files are read.');
  await page.keyboard.press('Control+3');
  const projectIcon = page.locator('.external-project-icon'); await projectIcon.waitFor();
  assert.equal(await projectIcon.evaluate(image => image.naturalWidth > 0 && image.src.startsWith('data:image/png;base64,')), true);
  assert.equal(await page.locator('.external-project').filter({ hasText: 'Missing app' }).locator('.external-project-heading > .ui-icon').count(), 1);
  await page.keyboard.press('Control+1');
  await page.evaluate(() => window.ada.dismissAllInputs([]));
  await page.getByRole('button', { name: 'Show dismissed messages', exact: true }).click();
  const search = page.getByRole('searchbox', { name: 'Search dismissed messages', exact: true });
  await search.fill('Here are your ideas');
  await until(async () => await page.locator('.dismissed-panel .conversation-turn').count() === 1);
  assert.equal(await page.locator('.dismissed-panel .conversation-turn').getAttribute('data-command-id'), fixture.snapshot.messages[0].commandId);
  await search.fill('no matching phrase'); await page.getByText('No matching messages.', { exact: true }).waitFor();
  const clearSearch = page.getByRole('button', { name: 'Clear search', exact: true });
  assert.equal(await clearSearch.evaluate(button => getComputedStyle(button).cursor), 'pointer');
  await clearSearch.click();
  await until(async () => await page.locator('.dismissed-panel .conversation-turn').count() === fixture.snapshot.messages.length);
  assert.equal(await search.inputValue(), ''); assert.equal(await search.evaluate(input => document.activeElement === input), true);
  await page.locator(`.dismissed-panel [data-command-id="${fixture.snapshot.messages[0].commandId}"]`).getByRole('button', { name: 'Restore to conversation', exact: true }).click();
  await until(() => page.evaluate(async id => !(await window.ada.state()).local.dismissed.includes(id), fixture.snapshot.messages[0].commandId));
  await page.getByRole('button', { name: 'Show conversation', exact: true }).click();
  await rail.getByRole('button', { name: 'Settings', exact: true }).click(); await page.getByRole('tab', { name: 'General', exact: true }).click();
  await autoHide.check(); await until(async () => !await autoHide.isDisabled());
  await desktop.evaluate(({ BrowserWindow }) => { const view = BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html'); view.showInactive(); view.emit('blur'); });
  await until(() => desktop.evaluate(({ BrowserWindow }) => !BrowserWindow.getAllWindows().find(window => window.webContents.getURL() === 'ada://app/index.html').isVisible()));
  await page.evaluate(async () => { await window.ada.setAutoHide(false); await window.ada.setOpenExpanded(true); });
  await desktop.close(); desktop = undefined;
  desktop = await electron.launch({ executablePath: resolve(packaged ? join(packaged, 'Ada.exe') : 'node_modules/electron/dist/electron.exe'), args: [...packaged ? [] : [resolve('dist/desktop/main.cjs')], '--background', '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows'], env });
  await desktop.firstWindow(); await until(() => desktop.windows().some(page => page.url() === 'ada://app/index.html'));
  await backgroundDesktop(desktop);
  const reopened = desktop.windows().find(page => page.url() === 'ada://app/index.html');
  await until(() => reopened.evaluate(async () => (await window.ada.state()).connection === 'connected'));
  assert.equal(await reopened.evaluate(async () => (await window.ada.state()).local.autoHide), false);
  assert.equal(await reopened.evaluate(async () => (await window.ada.state()).local.openExpanded), true);
  await reopened.getByRole('button', { name: 'Compact window', exact: true }).waitFor();
  assert.equal(await reopened.evaluate(() => innerWidth), 1040);
  await reopened.getByRole('button', { name: 'Compact window', exact: true }).click();
  await reopened.getByRole('button', { name: 'Expand window', exact: true }).waitFor();
  assert.equal(await reopened.evaluate(async () => (await window.ada.state()).local.navigationShortcuts.tasks), 'Ctrl+Alt+T');
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ typography, markdownReply: true, inlineFile: true, renderedOpen: true, relativeLinks: true, saveExact: true, autoHideOff: true, widths: [460, 760] }));
} finally {
  console.log('Closing the native fixture.');
  await desktop?.close(); for (const client of fixture.clients) client.end(); server.closeAllConnections(); await new Promise(done => server.close(done));
  console.log('Native fixture closed.');
  assert.equal(resolve(directory, '..'), resolve(tmpdir())); await rm(directory, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
}
