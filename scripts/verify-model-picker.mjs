import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';

export async function verifyModelPicker({ desktop, page, audit, waitForStableViewport }) {
  await page.getByRole('button', { name: 'Keep Ada open while using other windows' }).click();
  await page.waitForFunction(() => !document.querySelector('.model-trigger')?.disabled);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('.model-trigger').click();
  await page.locator('.model-option').first().waitFor();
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
  assert.ok(settingsFit.panelHeight < 440, 'Short settings fit their intrinsic height');
  assert.ok(settingsFit.bodyHeight <= settingsFit.contentHeight + 2, 'Short settings have no empty footer');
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
  await page.getByLabel('Model ID', { exact: true }).fill('draft-local-model');
  await page.getByRole('radio', { name: 'Qwen 3.5', exact: true }).check();
  await page.locator('#model-tab-settings').click();
  await page.locator('#model-tab-models').click();
  assert.equal(await page.getByLabel('Model ID', { exact: true }).inputValue(), 'draft-local-model', 'Tabs preserve local drafts');
  assert.equal(await page.getByRole('radio', { name: 'Qwen 3.5', exact: true }).isChecked(), true, 'Tabs preserve generation drafts');
  await page.getByRole('button', { name: 'Use local model', exact: true }).click();
  await page.waitForFunction(async () => (await window.ada.models()).configuration.local?.generationProfile === 'qwen35');
  await page.getByLabel('Model ID', { exact: true }).fill('different-local-model');
  assert.equal(await page.getByRole('radio', { name: 'Server defaults', exact: true }).isChecked(), true, 'Changing models resets generation');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#model-tab-settings').click();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('#model-panel-settings')).opacity === '1');
  assert.equal(await page.locator('#model-panel-settings').evaluate(panel => getComputedStyle(panel).transform), 'none');
  await audit(page, 'model-picker-settings');
  await page.locator('#model-tab-models').click();
  await audit(page, 'model-picker-local-draft');
  await page.screenshot({ path: 'tmp/desktop/model-picker-native-local.png' });
  console.log('Native picker widths, fixed header, tab motion, keyboard, scroll restoration, local drafts and reduced motion passed.');
}
