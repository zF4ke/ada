import assert from 'node:assert/strict';

export async function verifyLocalModelDiscovery(page) {
  const context = page.getByLabel('Loaded context tokens', { exact: true });
  const output = page.getByLabel('Maximum output tokens', { exact: true });
  const images = page.getByLabel('This model accepts images', { exact: true });
  async function settledContext() {
    await page.waitForFunction(() => {
      const clip = document.querySelector('.local-model-form .disclosure-clip');
      const content = clip?.querySelector('.disclosure-content');
      return clip && content && getComputedStyle(clip).opacity === '1' && clip.getBoundingClientRect().height >= content.getBoundingClientRect().height - 1;
    });
  }
  async function openContext() {
    const trigger = page.getByRole('button', { name: 'Context and images', exact: true });
    if (await trigger.getAttribute('aria-expanded') !== 'true') await trigger.click();
    await settledContext();
  }
  await page.getByRole('button', { name: 'Find models', exact: true }).click();
  await page.getByRole('button', { name: 'Vision model Q4_K_M loaded-alias', exact: true }).click();
  assert.equal(await page.getByLabel('Model ID', { exact: true }).inputValue(), 'loaded-alias', 'Friendly discovery selects the exact loaded alias');
  await openContext();
  assert.equal(await context.inputValue(), '16384', 'Discovery uses the loaded context rather than advertised capacity');
  assert.equal(await context.getAttribute('readonly'), '', 'Runtime loaded context is read-only');
  assert.equal(await images.isChecked(), true, 'New models use discovered image capability');
  await page.locator('.model-panel-scroll').evaluate(body => { body.scrollTop = body.scrollHeight; });
  await page.screenshot({ path: 'tmp/desktop/model-picker-native-loaded-context.png' });
  await output.fill('20000');
  const outputWarning = page.getByText(/^Lower maximum output tokens below .* to fit the loaded context\.$/);
  await outputWarning.waitFor();
  assert.equal(await outputWarning.isVisible(), true, 'An incompatible output limit requests explicit adjustment');
  assert.equal(await output.inputValue(), '20000', 'The UI never silently reduces the output allowance');
  await settledContext();
  await page.locator('.model-panel-scroll').evaluate(body => { body.scrollTop = body.scrollHeight; });
  await page.screenshot({ path: 'tmp/desktop/model-picker-native-output-mismatch.png' });
  await output.fill('4096');
  await page.getByRole('radio', { name: 'Qwen 3.5', exact: true }).check();
  await images.uncheck();
  await page.getByRole('button', { name: 'Use local model', exact: true }).click();
  await page.waitForFunction(async () => (await window.ada.models()).configuration.local?.model === 'loaded-alias');
  await page.getByRole('button', { name: 'Vision model Q4_K_M loaded-alias', exact: true }).waitFor();
  await openContext();
  assert.equal(await images.isChecked(), false, 'Saved vision opt-out survives rediscovery');
  assert.equal(await output.inputValue(), '4096', 'Discovery retains explicit output allowance');
  assert.equal(await page.getByRole('radio', { name: 'Qwen 3.5', exact: true }).isChecked(), true, 'Discovery retains explicit sampling profile');
  await page.getByRole('button', { name: 'Unloaded model', exact: true }).click();
  assert.equal(await context.getAttribute('readonly'), null, 'Unloaded models retain manual context');
  assert.equal(await context.inputValue(), '32768', 'Unloaded models do not use advertised maximum as loaded context');
  assert.equal(await page.getByText("This model does not advertise tool support. Load a model with tool support to use Ada's tools.", { exact: true }).isVisible(), true);
  await page.getByText("This model does not advertise tool support. Load a model with tool support to use Ada's tools.", { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'tmp/desktop/model-picker-native-tools-warning.png' });
  await page.getByLabel('Server URL', { exact: true }).fill('http://127.0.0.1:1236/v1');
  await page.getByRole('button', { name: 'Find models', exact: true }).click();
  await page.getByLabel('Server URL', { exact: true }).fill('http://127.0.0.1:1237/v1');
  await page.getByLabel('Model ID', { exact: true }).fill('manual-model');
  await context.fill('6144');
  await page.getByRole('button', { name: 'Find models', exact: true }).waitFor();
  assert.equal(await context.inputValue(), '6144', 'A delayed discovery cannot alter another endpoint draft');
  assert.equal(await page.getByRole('button', { name: 'Delayed model', exact: true }).count(), 0, 'Another endpoint cannot show stale suggestions');
  await page.getByLabel('Server URL', { exact: true }).fill('http://127.0.0.1:1234/v1');
  await page.getByRole('button', { name: 'Find models', exact: true }).click();
  await page.getByRole('button', { name: 'Vision model Q4_K_M loaded-alias', exact: true }).click();
  assert.equal(await context.inputValue(), '16384');
  assert.equal(await images.isChecked(), false, 'Returning to a saved model restores vision opt-out');
  assert.equal(await page.locator('.model-panel').evaluate(panel => panel.scrollWidth > panel.clientWidth), false, 'Long duplicate-name model IDs wrap within the picker');
  await page.getByLabel('Model ID', { exact: true }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'tmp/desktop/model-picker-native-discovery.png' });
}
