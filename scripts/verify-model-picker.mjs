import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { verifyLocalModelDiscovery } from './verify-local-model-discovery.mjs';
import { verifyProviderConnections } from './verify-provider-connections.mjs';

export async function verifyModelPicker({ desktop, page, audit, waitForStableViewport }) {
  await page.getByRole('button', { name: 'Keep Ada open while using other windows' }).click();
  await page.waitForFunction(() => !document.querySelector('.model-trigger')?.disabled);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('.model-trigger').click();
  await page.locator('.model-option').first().waitFor();
  assert.equal(await page.locator('[data-model="codex/gpt-6.1-sol"]').count(), 1, 'Current Sol is selectable');
  assert.equal(await page.locator('[data-model="codex/gpt-6-sol"]').count(), 0, 'Retired Sol is absent from the picker');
  const free = page.locator('[data-model="openrouter/free"]');
  assert.equal(await free.locator('.model-price-input').innerText(), '$0');
  assert.equal(await free.locator('.model-price-output').innerText(), '$0');
  assert.equal(await free.locator('.model-score').innerText(), 'Unscored', 'Variable router never borrows a model score');
  assert.equal(await free.getByRole('combobox').count(), 0, 'Virtual router has no synthetic provider picker');
  assert.equal(await free.locator('.model-price-input').getAttribute('title').then(title => title.includes('fixture')), false, 'Verified router price does not invent a provider');
  const unavailable = page.locator('[data-model="z-ai/glm-5.3-flash"]');
  assert.equal(await unavailable.locator('.model-price-combined').innerText(), 'Unavailable', 'Confirmed missing routes differ from unpublished prices');
  assert.match(await unavailable.locator('.model-price-combined').getAttribute('title'), /Choose another model or provider/);
  const unknown = page.locator('.model-option').filter({ has: page.locator('.model-price-combined', { hasText: 'Not published' }) }).first();
  assert.ok(await unknown.count(), 'A model with unknown pricing is not labeled unavailable');
  await mkdir('tmp/desktop', { recursive: true });
  await page.locator('#model-tab-settings').click();
  await page.waitForFunction(() => {
    const content = document.querySelector('.model-panel-content'), body = document.querySelector('.model-panel-scroll');
    return body.clientHeight <= content.scrollHeight + 2;
  });
  await waitForStableViewport(page);
  const settingsFit = await page.evaluate(() => {
    const panel = document.querySelector('.model-panel'), body = document.querySelector('.model-panel-scroll'), content = document.querySelector('.model-panel-content');
    return { panelHeight: panel.clientHeight, contentHeight: content.scrollHeight, bodyHeight: body.clientHeight };
  });
  assert.ok(settingsFit.bodyHeight <= settingsFit.contentHeight + 2, 'Settings scroll their real content without an empty footer');
  await verifyProviderConnections(page, audit, desktop);
  await page.screenshot({ path: 'tmp/desktop/model-picker-native-settings-fit.png' });
  await page.locator('#model-tab-models').click();
  for (const width of [720, 380, 320]) {
    await desktop.evaluate(({ BrowserWindow }, width) => {
      const view = BrowserWindow.getAllWindows().find(view => view.webContents.getURL() === 'ada://app/index.html');
      view.emit('will-resize'); view.setSize(width, 740); view.emit('resized');
    }, width);
    await waitForStableViewport(page);
    const geometry = await page.evaluate(() => {
      const panel = document.querySelector('.model-panel'), header = document.querySelector('.model-panel-navigation'), body = document.querySelector('.model-panel-scroll');
      return { width: innerWidth, overflow: document.documentElement.scrollWidth > innerWidth || panel.scrollWidth > panel.clientWidth,
        gap: body.getBoundingClientRect().top - header.getBoundingClientRect().bottom,
        headerColor: getComputedStyle(header).backgroundColor, panelColor: getComputedStyle(panel).backgroundColor };
    });
    assert.equal(geometry.overflow, false, `Picker fits its ${geometry.width}px native viewport`);
    assert.equal(geometry.gap, 0, 'Fixed header meets the scroll body');
    assert.equal(geometry.headerColor, geometry.panelColor, 'Header uses the panel surface');
    await page.screenshot({ path: `tmp/desktop/model-picker-native-requested-${width}.png` });
    console.log(`Native requested width ${width}px, actual viewport ${geometry.width}px.`);
  }
  await page.locator('.model-panel-scroll').evaluate(body => { body.scrollTop = 180; });
  const position = await page.locator('.model-panel-scroll').evaluate(body => body.scrollTop);
  const frames = await page.evaluate(async () => {
    document.querySelector('#model-tab-settings').click();
    const frames = [];
    for (let index = 0; index < 24; index++) {
      await new Promise(requestAnimationFrame);
      frames.push({ opacity: Number(getComputedStyle(document.querySelector('#model-panel-settings')).opacity),
        selection: document.querySelector('.model-tab-selection').getBoundingClientRect().left });
    }
    return frames;
  });
  assert.ok(frames.some(frame => frame.opacity > 0 && frame.opacity < 1), 'Tab content visibly enters');
  assert.ok(Math.max(...frames.map(frame => frame.selection)) - Math.min(...frames.map(frame => frame.selection)) > 1, 'Tab selection moves between controls');
  await page.locator('#model-tab-settings').focus();
  await page.keyboard.press('ArrowLeft');
  assert.equal(await page.locator('#model-tab-models').evaluate(tab => document.activeElement === tab), true);
  assert.equal(await page.locator('.model-panel-scroll').evaluate(body => body.scrollTop), position, 'Tab scroll is restored');
  await page.locator('.model-trigger').click();
  await page.locator('.model-panel').waitFor({ state: 'detached' });
  await page.locator('.model-trigger').click();
  assert.equal(await page.locator('.model-panel-scroll').evaluate(body => body.scrollTop), position, 'Closing preserves scroll');
  await page.getByRole('radio', { name: /Local model/ }).click();
  await page.locator('#model-tab-settings').click();
  await page.getByLabel('Model ID', { exact: true }).fill('draft-local-model');
  await page.getByRole('radio', { name: 'Qwen 3.5 recommended', exact: true }).check();
  assert.equal(await page.getByRole('button', { name: 'Context and images', exact: true }).count(), 0, 'Context settings are direct controls rather than another disclosure');
  await page.getByLabel('Loaded context tokens', { exact: true }).fill('40960');
  await page.getByLabel('Maximum output tokens', { exact: true }).fill('3072');
  await page.getByLabel('This model accepts images', { exact: true }).check();
  const serverUrl = await page.getByLabel('Server URL', { exact: true }).inputValue();
  await page.getByLabel('Model ID', { exact: true }).fill('different-local-model');
  assert.equal(await page.getByRole('radio', { name: 'Runtime defaults', exact: true }).isChecked(), true, 'Unseen models start with server generation');
  assert.equal(await page.getByLabel('Loaded context tokens', { exact: true }).inputValue(), '32768', 'Unseen models have independent context defaults');
  assert.equal(await page.getByLabel('Maximum output tokens', { exact: true }).inputValue(), '2048', 'Unseen models have independent output defaults');
  assert.equal(await page.getByLabel('This model accepts images', { exact: true }).isChecked(), false, 'Unseen models do not inherit image support');
  await page.getByLabel('Model ID', { exact: true }).fill('draft-local-model');
  assert.equal(await page.getByLabel('Loaded context tokens', { exact: true }).inputValue(), '40960', 'Switching back restores model context drafts');
  assert.equal(await page.getByLabel('Maximum output tokens', { exact: true }).inputValue(), '3072', 'Switching back restores output drafts');
  assert.equal(await page.getByLabel('This model accepts images', { exact: true }).isChecked(), true, 'Switching back restores model image support');
  await page.getByLabel('Server URL', { exact: true }).fill('http://127.0.0.1:1235/v1');
  assert.equal(await page.getByLabel('Loaded context tokens', { exact: true }).inputValue(), '32768', 'A different server does not inherit model limits');
  await page.getByLabel('Server URL', { exact: true }).fill(`${serverUrl.replace(/\/$/, '')}/`);
  assert.equal(await page.getByLabel('Loaded context tokens', { exact: true }).inputValue(), '40960', 'Normalized endpoints restore their model draft');
  await page.locator('#model-tab-settings').click();
  await page.locator('#model-tab-models').click();
  await page.locator('#model-tab-settings').click();
  assert.equal(await page.getByLabel('Model ID', { exact: true }).inputValue(), 'draft-local-model', 'Tabs preserve local drafts');
  assert.equal(await page.getByRole('radio', { name: 'Qwen 3.5 recommended', exact: true }).isChecked(), true, 'Tabs preserve generation drafts');
  await page.getByRole('button', { name: 'Use model', exact: true }).click();
  await page.waitForFunction(async () => (await window.ada.models()).configuration.local?.generationProfile === 'qwen35');
  await page.getByLabel('Model ID', { exact: true }).fill('different-local-model');
  assert.equal(await page.getByRole('radio', { name: 'Runtime defaults', exact: true }).isChecked(), true, 'Changing models resets generation');
  await page.getByRole('button', { name: 'Refresh model information', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('.model-refresh').disabled);
  assert.equal(await page.getByLabel('Model ID', { exact: true }).inputValue(), 'different-local-model', 'Metadata refresh preserves unsaved model drafts');
  await page.evaluate(async () => {
    const { configuration } = await window.ada.models();
    await window.ada.configureModels({ ...configuration, local: { ...configuration.local, model: 'restored-local-model', contextLength: 16384, maxOutputTokens: 1024, images: false, generationProfile: 'server' } });
    window.dispatchEvent(new Event('ada:model-settings-changed'));
  });
  await page.waitForFunction(() => document.querySelector('.local-model-form input[autocomplete="off"]')?.value === 'restored-local-model');
  assert.equal(await page.getByRole('radio', { name: 'Runtime defaults', exact: true }).isChecked(), true, 'Restored configuration replaces old local drafts');
  assert.equal(await page.getByLabel('Loaded context tokens', { exact: true }).inputValue(), '16384', 'Restored configuration replaces context drafts');
  await page.locator('.model-trigger').click();
  await page.locator('.model-panel').waitFor({ state: 'detached' });
  await page.evaluate(async () => {
    const { configuration } = await window.ada.models();
    await window.ada.configureModels({ ...configuration, local: { ...configuration.local, model: 'external-local-model' } });
  });
  await page.locator('.model-trigger').click();
  await page.waitForFunction(() => document.querySelector('.local-model-form input[autocomplete="off"]')?.value === 'external-local-model');
  assert.equal(await page.getByLabel('Model ID', { exact: true }).inputValue(), 'external-local-model', 'Opening the picker refreshes external configuration changes');
  await verifyLocalModelDiscovery(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#model-tab-settings').click();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#model-panel-settings')).opacity === '1');
  assert.equal(await page.locator('#model-panel-settings').evaluate(panel => getComputedStyle(panel).transform), 'none');
  await audit(page, 'model-picker-settings');
  await page.locator('#model-tab-settings').click();
  await audit(page, 'model-picker-local-draft');
  await page.screenshot({ path: 'tmp/desktop/model-picker-native-local.png' });
  console.log('Native picker widths, fixed header, tab motion, keyboard, scroll restoration, per-model drafts, restored settings and reduced motion passed.');
}
